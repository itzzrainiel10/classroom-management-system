-- "Delete conversation" for one person: their copy is cleared (the other person keeps theirs).
-- Messages from before cleared_at stop being readable for them; a new message brings the
-- conversation back with only the new messages.
ALTER TABLE public.conversation_participants ADD COLUMN cleared_at timestamptz;

/** Whether I may see a message sent at this time in this conversation (member, and not cleared by me). */
CREATE OR REPLACE FUNCTION public.can_see_message(_conversation uuid, _sent_at timestamptz)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.conversation_participants
                 WHERE conversation_id = _conversation AND user_id = auth.uid()
                   AND (cleared_at IS NULL OR _sent_at > cleared_at))
$function$;
REVOKE EXECUTE ON FUNCTION public.can_see_message(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_message(uuid, timestamptz) TO authenticated, service_role;

DROP POLICY "Members read messages" ON public.messages;
CREATE POLICY "Members read messages" ON public.messages AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.can_see_message(conversation_id, created_at));

CREATE OR REPLACE FUNCTION public.delete_conversation(_conversation uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _at timestamptz := clock_timestamp();
BEGIN
  IF NOT public.is_conversation_member(_conversation) THEN RAISE EXCEPTION 'Conversation not found'; END IF;
  UPDATE public.conversation_participants SET cleared_at = _at, last_read_at = _at, archived_at = NULL
    WHERE conversation_id = _conversation AND user_id = auth.uid();
  UPDATE public.notifications SET read_at = _at
    WHERE user_id = auth.uid() AND kind = 'direct_message' AND ref_id = _conversation AND read_at IS NULL;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.delete_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_conversation(uuid) TO authenticated, service_role;

-- Search skips what I cleared.
CREATE OR REPLACE FUNCTION public.search_messages(_q text)
 RETURNS TABLE(conversation_id uuid, message_id uuid, body text, created_at timestamptz, sender_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT m.conversation_id, m.id, m.body, m.created_at, m.sender_id
  FROM public.messages m
  JOIN public.conversation_participants me ON me.conversation_id = m.conversation_id AND me.user_id = auth.uid()
  WHERE m.deleted_at IS NULL AND (me.cleared_at IS NULL OR m.created_at > me.cleared_at)
    AND length(btrim(COALESCE(_q, ''))) >= 2
    AND m.body ILIKE '%' || replace(replace(replace(btrim(_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  ORDER BY m.created_at DESC
  LIMIT 50
$function$;

CREATE OR REPLACE FUNCTION public.my_conversations()
 RETURNS TABLE(id uuid, other_id uuid, other_name text, other_role text, other_email text, other_student_number text, other_section text,
               class_label text, classes jsonb, last_message_at timestamptz, last_message_preview text, last_sender_id uuid,
               unread integer, archived boolean, other_last_read_at timestamptz, can_send boolean, created_at timestamptz)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT cv.id,
         o.user_id,
         COALESCE(NULLIF(btrim(op.full_name), ''), op.email, 'Unknown'),
         o.role,
         COALESCE(op.email, ''),
         CASE WHEN o.role = 'student' THEN COALESCE(op.student_number, '') ELSE '' END,
         CASE WHEN o.role = 'student' THEN COALESCE((SELECT s.name FROM public.sections s WHERE s.id = op.section_id), '') ELSE '' END,
         COALESCE((SELECT c.code || CASE WHEN c.section <> '' THEN ' · ' || c.section ELSE '' END FROM public.classes c WHERE c.id = cv.class_id), ''),
         COALESCE((SELECT jsonb_agg(jsonb_build_object('class_id', s.class_id, 'code', s.code, 'title', s.title, 'section', s.section))
                   FROM public.shared_classes(cv.student_id, cv.instructor_id) s), '[]'::jsonb),
         cv.last_message_at,
         cv.last_message_preview,
         cv.last_sender_id,
         (SELECT count(*)::int FROM public.messages m
           WHERE m.conversation_id = cv.id AND m.sender_id <> auth.uid() AND m.deleted_at IS NULL AND m.created_at > COALESCE(me.last_read_at, '-infinity'::timestamptz)),
         me.archived_at IS NOT NULL,
         o.last_read_at,
         public.can_message(cv.student_id, cv.instructor_id),
         cv.created_at
  FROM public.conversation_participants me
  JOIN public.conversations cv ON cv.id = me.conversation_id
  JOIN public.conversation_participants o ON o.conversation_id = cv.id AND o.user_id <> me.user_id
  LEFT JOIN public.profiles op ON op.id = o.user_id
  WHERE me.user_id = auth.uid()
    -- hidden after "Delete conversation" until a new message arrives
    AND (me.cleared_at IS NULL OR cv.last_message_at > me.cleared_at)
  ORDER BY COALESCE(cv.last_message_at, cv.created_at) DESC
$function$;

