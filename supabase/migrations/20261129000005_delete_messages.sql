-- The sender can delete (unsend) their own message: it is removed for both people and shows as
-- "Message deleted". Kept as an empty row so both sides update live and the order stays the same.
ALTER TABLE public.messages ADD COLUMN deleted_at timestamptz;

CREATE OR REPLACE FUNCTION public.delete_message(_message uuid)
 RETURNS public.messages
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _row public.messages;
  _last public.messages;
BEGIN
  SELECT * INTO _row FROM public.messages WHERE id = _message;
  IF NOT FOUND OR _row.sender_id <> auth.uid() THEN
    RAISE EXCEPTION 'You can only delete your own messages.';
  END IF;
  IF _row.deleted_at IS NOT NULL THEN RETURN _row; END IF;
  UPDATE public.messages SET body = '', attachments = '[]'::jsonb, deleted_at = now() WHERE id = _message RETURNING * INTO _row;

  -- The conversation list shows the latest message: update it if that one was deleted.
  SELECT * INTO _last FROM public.messages WHERE conversation_id = _row.conversation_id ORDER BY created_at DESC LIMIT 1;
  IF _last.id = _row.id THEN
    UPDATE public.conversations SET last_message_preview = 'Message deleted' WHERE id = _row.conversation_id;
  END IF;
  -- An unread notice that showed this message's text no longer does.
  UPDATE public.notifications SET body = 'Message deleted'
    WHERE kind = 'direct_message' AND ref_id = _row.conversation_id AND read_at IS NULL AND _last.id = _row.id;
  RETURN _row;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.delete_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_message(uuid) TO authenticated, service_role;

-- Deleted messages don't count as unread or show up in search.
CREATE OR REPLACE FUNCTION public.my_unread_message_count()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT count(*)::int FROM public.conversation_participants me
  JOIN public.messages m ON m.conversation_id = me.conversation_id
  WHERE me.user_id = auth.uid() AND me.archived_at IS NULL AND m.sender_id <> auth.uid() AND m.deleted_at IS NULL
    AND m.created_at > COALESCE(me.last_read_at, '-infinity'::timestamptz)
$function$;

CREATE OR REPLACE FUNCTION public.search_messages(_q text)
 RETURNS TABLE(conversation_id uuid, message_id uuid, body text, created_at timestamptz, sender_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT m.conversation_id, m.id, m.body, m.created_at, m.sender_id
  FROM public.messages m
  JOIN public.conversation_participants me ON me.conversation_id = m.conversation_id AND me.user_id = auth.uid()
  WHERE m.deleted_at IS NULL AND length(btrim(COALESCE(_q, ''))) >= 2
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
  ORDER BY COALESCE(cv.last_message_at, cv.created_at) DESC
$function$;


/* ---------- Reactions (one per person per message, like Messenger) ---------- */

CREATE TABLE public.message_reactions (
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- NULL = removed (kept as an update so live changes respect row-level security).
  emoji text CHECK (emoji IN ('❤️', '😆', '😮', '😢', '😡', '👍')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX message_reactions_conversation ON public.message_reactions (conversation_id);
ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read reactions" ON public.message_reactions AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.is_conversation_member(conversation_id));
REVOKE ALL ON public.message_reactions FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.message_reactions FROM authenticated;
GRANT SELECT ON public.message_reactions TO authenticated;
GRANT ALL ON public.message_reactions TO service_role;

/** Sets my reaction on a message (another emoji replaces it; NULL or the same emoji removes it). */
CREATE OR REPLACE FUNCTION public.react_message(_message uuid, _emoji text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _row public.messages;
  _cur text;
BEGIN
  SELECT * INTO _row FROM public.messages WHERE id = _message;
  IF NOT FOUND OR NOT public.is_conversation_member(_row.conversation_id) THEN RAISE EXCEPTION 'Message not found'; END IF;
  IF _row.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'This message was deleted.'; END IF;
  SELECT emoji INTO _cur FROM public.message_reactions WHERE message_id = _message AND user_id = auth.uid();
  IF _emoji IS NULL OR _emoji = _cur THEN
    UPDATE public.message_reactions SET emoji = NULL, created_at = now() WHERE message_id = _message AND user_id = auth.uid();
    RETURN NULL;
  END IF;
  IF _emoji NOT IN ('❤️', '😆', '😮', '😢', '😡', '👍') THEN RAISE EXCEPTION 'Unknown reaction'; END IF;
  INSERT INTO public.message_reactions (message_id, conversation_id, user_id, emoji)
  VALUES (_message, _row.conversation_id, auth.uid(), _emoji)
  ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = now();
  RETURN _emoji;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.react_message(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.react_message(uuid, text) TO authenticated, service_role;

-- Reactions on a deleted message go away with it.
CREATE OR REPLACE FUNCTION public.trg_clear_reactions_on_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    UPDATE public.message_reactions SET emoji = NULL WHERE message_id = NEW.id AND emoji IS NOT NULL;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER messages_clear_reactions AFTER UPDATE OF deleted_at ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.trg_clear_reactions_on_delete();

ALTER PUBLICATION supabase_realtime ADD TABLE public.message_reactions;
