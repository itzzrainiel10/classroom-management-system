-- Private messages between a student and their instructor (Instructor website + mobile app).
--
--   conversations             one per student–instructor pair (never duplicated across devices)
--   conversation_participants both people: read status (last_read_at) and archive, per person
--   messages                  text and attachments; written only through send_message()
--   device_tokens             Expo push tokens of the phones a person is signed in on
--   notifications (existing)  in-app notice "New message from …" (kind 'direct_message', one per conversation)
--
-- A student may message the instructors of the classes they are enrolled in (class roster email),
-- and an instructor their enrolled students. When the classes end (semester archived) the history
-- stays readable but no new messages can be sent. Every rule is checked here, on the server.

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

/* ---------- Tables ---------- */

CREATE TABLE public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  instructor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- The class it was started from (shown as the subject); may be cleared when the class is deleted.
  class_id uuid REFERENCES public.classes(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz,
  last_message_preview text NOT NULL DEFAULT '',
  last_sender_id uuid,
  UNIQUE (student_id, instructor_id),
  CHECK (student_id <> instructor_id)
);
CREATE INDEX conversations_instructor ON public.conversations (instructor_id, last_message_at DESC);
CREATE INDEX conversations_student ON public.conversations (student_id, last_message_at DESC);

CREATE TABLE public.conversation_participants (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('student', 'instructor')),
  last_read_at timestamptz,
  archived_at timestamptz,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX conversation_participants_user ON public.conversation_participants (user_id);

CREATE TABLE public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '',
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Set by the app so a message re-sent after a network drop is stored once.
  client_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (sender_id, client_id),
  CHECK (length(body) <= 4000),
  CHECK (jsonb_typeof(attachments) = 'array')
);
CREATE INDEX messages_conversation ON public.messages (conversation_id, created_at DESC);

CREATE TABLE public.device_tokens (
  token text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX device_tokens_user ON public.device_tokens (user_id);

/* ---------- Who may talk to whom ---------- */

CREATE OR REPLACE FUNCTION public.is_conversation_member(_conversation uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.conversation_participants WHERE conversation_id = _conversation AND user_id = auth.uid())
$function$;

/** Same, for storage paths "<conversation id>/<file>" (false for anything that isn't a conversation id). */
CREATE OR REPLACE FUNCTION public.is_conversation_member_path(_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN public.is_conversation_member(split_part(_name, '/', 1)::uuid);
EXCEPTION WHEN others THEN
  RETURN false;
END;
$function$;

/** The classes (not archived) where this instructor teaches this student. Empty = they may not message. */
CREATE OR REPLACE FUNCTION public.shared_classes(_student uuid, _instructor uuid)
 RETURNS TABLE(class_id uuid, code text, title text, section text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT c.id, c.code, c.title, c.section
  FROM public.classes c
  JOIN public.class_students cs ON cs.class_id = c.id
  JOIN public.profiles p ON p.id = _student AND lower(trim(p.email)) = lower(trim(cs.email))
  WHERE c.instructor_id = _instructor AND c.archived_at IS NULL
  ORDER BY c.code, c.section
$function$;

CREATE OR REPLACE FUNCTION public.can_message(_student uuid, _instructor uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.shared_classes(_student, _instructor))
     AND EXISTS (SELECT 1 FROM public.profiles WHERE id = _student AND status = 'active')
     AND EXISTS (SELECT 1 FROM public.profiles WHERE id = _instructor AND status = 'active')
$function$;

/* ---------- Row-level security (reads only; every write goes through the functions below) ---------- */

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members read conversations" ON public.conversations AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.is_conversation_member(id));
CREATE POLICY "Members read participants" ON public.conversation_participants AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.is_conversation_member(conversation_id));
CREATE POLICY "Members read messages" ON public.messages AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.is_conversation_member(conversation_id));
CREATE POLICY "Own device tokens" ON public.device_tokens AS PERMISSIVE FOR SELECT TO authenticated
  USING (user_id = auth.uid());

REVOKE ALL ON public.conversations, public.conversation_participants, public.messages, public.device_tokens FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.conversations, public.conversation_participants, public.messages, public.device_tokens FROM authenticated;
GRANT SELECT ON public.conversations, public.conversation_participants, public.messages, public.device_tokens TO authenticated;
GRANT ALL ON public.conversations, public.conversation_participants, public.messages, public.device_tokens TO service_role;

/* ---------- People you can message ---------- */

/**
 * Students: their instructors. Instructors: their enrolled students who have an account.
 * With the classes you share and the existing conversation, if any.
 */
CREATE OR REPLACE FUNCTION public.message_contacts()
 RETURNS TABLE(user_id uuid, full_name text, role text, email text, student_number text, section_name text, classes jsonb, conversation_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT p.id, lower(trim(p.email)) AS email FROM public.profiles p WHERE p.id = auth.uid() AND p.status = 'active'),
  pairs AS (
    -- I am the student
    SELECT c.instructor_id AS other, 'instructor'::text AS role, c.id AS class_id, c.code, c.title, c.section
    FROM me JOIN public.class_students cs ON lower(trim(cs.email)) = me.email
    JOIN public.classes c ON c.id = cs.class_id AND c.archived_at IS NULL AND c.instructor_id <> me.id
    UNION ALL
    -- I am the instructor
    SELECT p.id, 'student', c.id, c.code, c.title, c.section
    FROM me JOIN public.classes c ON c.instructor_id = me.id AND c.archived_at IS NULL
    JOIN public.class_students cs ON cs.class_id = c.id
    JOIN public.profiles p ON lower(trim(p.email)) = lower(trim(cs.email)) AND p.id <> me.id
  )
  SELECT pr.id,
         COALESCE(NULLIF(btrim(pr.full_name), ''), pr.email),
         x.role,
         pr.email,
         CASE WHEN x.role = 'student' THEN COALESCE(pr.student_number, '') ELSE '' END,
         CASE WHEN x.role = 'student' THEN COALESCE((SELECT s.name FROM public.sections s WHERE s.id = pr.section_id), '') ELSE '' END,
         jsonb_agg(DISTINCT jsonb_build_object('class_id', x.class_id, 'code', x.code, 'title', x.title, 'section', x.section)),
         (SELECT cv.id FROM public.conversations cv
           WHERE (cv.student_id = auth.uid() AND cv.instructor_id = pr.id) OR (cv.instructor_id = auth.uid() AND cv.student_id = pr.id))
  FROM (SELECT DISTINCT * FROM pairs) x
  JOIN public.profiles pr ON pr.id = x.other AND pr.status = 'active'
  GROUP BY pr.id, pr.full_name, pr.email, pr.student_number, pr.section_id, x.role
  ORDER BY 2
$function$;

/* ---------- Conversations ---------- */

/** Opens (or creates) the one conversation with this person. */
CREATE OR REPLACE FUNCTION public.start_conversation(_other uuid, _class_id uuid DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _me uuid := auth.uid();
  _student uuid;
  _instructor uuid;
  _id uuid;
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  IF public.can_message(_me, _other) THEN
    _student := _me; _instructor := _other;
  ELSIF public.can_message(_other, _me) THEN
    _student := _other; _instructor := _me;
  ELSE
    RAISE EXCEPTION 'You can only message the instructors of your classes, or the students in your classes.';
  END IF;
  IF _class_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.shared_classes(_student, _instructor) s WHERE s.class_id = _class_id) THEN
    _class_id := NULL;
  END IF;

  INSERT INTO public.conversations (student_id, instructor_id, class_id)
  VALUES (_student, _instructor, _class_id)
  ON CONFLICT (student_id, instructor_id) DO UPDATE SET class_id = COALESCE(public.conversations.class_id, EXCLUDED.class_id)
  RETURNING id INTO _id;
  INSERT INTO public.conversation_participants (conversation_id, user_id, role)
  VALUES (_id, _student, 'student'), (_id, _instructor, 'instructor')
  ON CONFLICT (conversation_id, user_id) DO NOTHING;
  UPDATE public.conversation_participants SET archived_at = NULL WHERE conversation_id = _id AND user_id = _me;
  RETURN _id;
END;
$function$;

/** Instructor shortcut from a class roster (students are listed by email there). */
CREATE OR REPLACE FUNCTION public.start_conversation_with_student(_class_id uuid, _email text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _student uuid;
BEGIN
  IF NOT public.is_class_instructor(_class_id) THEN RAISE EXCEPTION 'Not your class'; END IF;
  SELECT p.id INTO _student FROM public.profiles p
    JOIN public.class_students cs ON cs.class_id = _class_id AND lower(trim(cs.email)) = lower(trim(p.email))
    WHERE lower(trim(p.email)) = lower(trim(_email));
  IF _student IS NULL THEN RAISE EXCEPTION 'This student hasn’t signed in to the app yet, so they can’t receive messages.'; END IF;
  RETURN public.start_conversation(_student, _class_id);
END;
$function$;

/** My conversations, newest first, with the other person, the classes you share and unread counts. */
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
           WHERE m.conversation_id = cv.id AND m.sender_id <> auth.uid() AND m.created_at > COALESCE(me.last_read_at, '-infinity'::timestamptz)),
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

/** Unread messages across all conversations (for badges). */
CREATE OR REPLACE FUNCTION public.my_unread_message_count()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT count(*)::int FROM public.conversation_participants me
  JOIN public.messages m ON m.conversation_id = me.conversation_id
  WHERE me.user_id = auth.uid() AND me.archived_at IS NULL AND m.sender_id <> auth.uid()
    AND m.created_at > COALESCE(me.last_read_at, '-infinity'::timestamptz)
$function$;

/* ---------- Sending ---------- */

/**
 * Sends a message. The text is cleaned (control characters removed, max 4000 characters); attachments
 * must be files already uploaded to this conversation's folder in "message-files" (max 5, 10 MB each).
 * Sending the same client_id twice (an offline retry) stores it once. The other person gets one in-app
 * notification per conversation (updated, not repeated) and a push notification on their phones.
 */
CREATE OR REPLACE FUNCTION public.send_message(_conversation uuid, _body text, _attachments jsonb DEFAULT '[]'::jsonb, _client_id uuid DEFAULT NULL)
 RETURNS public.messages
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _me uuid := auth.uid();
  _cv public.conversations;
  _row public.messages;
  _text text;
  _att jsonb := COALESCE(_attachments, '[]'::jsonb);
  _a jsonb;
  _clean jsonb := '[]'::jsonb;
  _to uuid;
  _name text;
  _preview text;
  _notice uuid;
  _tokens jsonb;
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  IF NOT public.is_conversation_member(_conversation) THEN RAISE EXCEPTION 'Conversation not found'; END IF;
  IF _client_id IS NOT NULL THEN
    SELECT * INTO _row FROM public.messages WHERE sender_id = _me AND client_id = _client_id;
    IF FOUND THEN RETURN _row; END IF;
  END IF;
  SELECT * INTO _cv FROM public.conversations WHERE id = _conversation;
  IF NOT public.can_message(_cv.student_id, _cv.instructor_id) THEN
    RAISE EXCEPTION 'You can’t send new messages here: you no longer share an active class.';
  END IF;

  _text := btrim(regexp_replace(COALESCE(_body, ''), '[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]', '', 'g'));
  IF length(_text) > 4000 THEN RAISE EXCEPTION 'Messages can be up to 4000 characters.'; END IF;

  IF jsonb_typeof(_att) <> 'array' THEN RAISE EXCEPTION 'Invalid attachments'; END IF;
  IF jsonb_array_length(_att) > 5 THEN RAISE EXCEPTION 'Attach up to 5 files per message.'; END IF;
  FOR _a IN SELECT * FROM jsonb_array_elements(_att) LOOP
    IF jsonb_typeof(_a) <> 'object' OR COALESCE(_a->>'path', '') NOT LIKE _conversation::text || '/%' OR (_a->>'path') LIKE '%..%' THEN
      RAISE EXCEPTION 'Invalid attachment';
    END IF;
    IF COALESCE((_a->>'size')::bigint, 0) > 10485760 THEN RAISE EXCEPTION 'Attachments can be up to 10 MB each.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'message-files' AND o.name = _a->>'path') THEN
      RAISE EXCEPTION 'An attachment didn’t finish uploading. Try again.';
    END IF;
    _clean := _clean || jsonb_build_array(jsonb_build_object(
      'path', _a->>'path',
      'name', left(regexp_replace(COALESCE(_a->>'name', 'file'), '[\u0000-\u001F/\\]', '', 'g'), 120),
      'size', COALESCE((_a->>'size')::bigint, 0),
      'type', left(COALESCE(_a->>'type', ''), 100)));
  END LOOP;
  IF _text = '' AND jsonb_array_length(_clean) = 0 THEN RAISE EXCEPTION 'Write a message first.'; END IF;

  INSERT INTO public.messages (conversation_id, sender_id, body, attachments, client_id)
  VALUES (_conversation, _me, _text, _clean, _client_id)
  RETURNING * INTO _row;

  _preview := CASE WHEN _text <> '' THEN left(regexp_replace(_text, '\s+', ' ', 'g'), 140)
                   ELSE '📎 ' || (_clean->0->>'name') || CASE WHEN jsonb_array_length(_clean) > 1 THEN ' +' || (jsonb_array_length(_clean) - 1) ELSE '' END END;
  UPDATE public.conversations SET last_message_at = _row.created_at, last_message_preview = _preview, last_sender_id = _me WHERE id = _conversation;
  -- A new message brings an archived conversation back; the sender has read everything so far.
  UPDATE public.conversation_participants SET archived_at = NULL WHERE conversation_id = _conversation;
  UPDATE public.conversation_participants SET last_read_at = _row.created_at WHERE conversation_id = _conversation AND user_id = _me;

  -- Notify the other person (never the sender).
  _to := CASE WHEN _me = _cv.student_id THEN _cv.instructor_id ELSE _cv.student_id END;
  SELECT COALESCE(NULLIF(btrim(full_name), ''), email) INTO _name FROM public.profiles WHERE id = _me;
  SELECT n.id INTO _notice FROM public.notifications n
    WHERE n.user_id = _to AND n.kind = 'direct_message' AND n.ref_id = _conversation AND n.read_at IS NULL LIMIT 1;
  IF _notice IS NOT NULL THEN
    UPDATE public.notifications SET title = 'New messages from ' || COALESCE(_name, 'someone'), body = _preview, created_at = clock_timestamp() WHERE id = _notice;
  ELSE
    PERFORM public.notify(_to, 'direct_message', 'New message from ' || COALESCE(_name, 'someone'), _preview, _cv.class_id, _conversation);
  END IF;

  -- Push to the other person's phones (Expo). A push problem never blocks the message.
  BEGIN
    SELECT jsonb_agg(jsonb_build_object(
             'to', t.token, 'sound', 'default', 'title', COALESCE(_name, 'New message'), 'body', _preview,
             'data', jsonb_build_object('url', '/messages/' || _conversation, 'conversationId', _conversation)))
      INTO _tokens FROM public.device_tokens t WHERE t.user_id = _to;
    IF _tokens IS NOT NULL THEN
      PERFORM net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        body := _tokens,
        headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb);
    END IF;
  EXCEPTION WHEN others THEN
    NULL;
  END;
  RETURN _row;
END;
$function$;

/** Marks the conversation read (syncs to every device) and clears its message notification. */
CREATE OR REPLACE FUNCTION public.mark_conversation_read(_conversation uuid)
 RETURNS timestamptz
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _at timestamptz := clock_timestamp();
BEGIN
  IF NOT public.is_conversation_member(_conversation) THEN RAISE EXCEPTION 'Conversation not found'; END IF;
  UPDATE public.conversation_participants SET last_read_at = _at
    WHERE conversation_id = _conversation AND user_id = auth.uid() AND (last_read_at IS NULL OR last_read_at < _at);
  UPDATE public.notifications SET read_at = _at
    WHERE user_id = auth.uid() AND kind = 'direct_message' AND ref_id = _conversation AND read_at IS NULL;
  RETURN _at;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_conversation_archived(_conversation uuid, _archived boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_conversation_member(_conversation) THEN RAISE EXCEPTION 'Conversation not found'; END IF;
  UPDATE public.conversation_participants SET archived_at = CASE WHEN _archived THEN now() END
    WHERE conversation_id = _conversation AND user_id = auth.uid();
END;
$function$;

/** Messages containing the words, in my conversations only. */
CREATE OR REPLACE FUNCTION public.search_messages(_q text)
 RETURNS TABLE(conversation_id uuid, message_id uuid, body text, created_at timestamptz, sender_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT m.conversation_id, m.id, m.body, m.created_at, m.sender_id
  FROM public.messages m
  JOIN public.conversation_participants me ON me.conversation_id = m.conversation_id AND me.user_id = auth.uid()
  WHERE length(btrim(COALESCE(_q, ''))) >= 2
    AND m.body ILIKE '%' || replace(replace(replace(btrim(_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  ORDER BY m.created_at DESC
  LIMIT 50
$function$;

/* ---------- Push tokens ---------- */

CREATE OR REPLACE FUNCTION public.register_device_token(_token text, _platform text DEFAULT '')
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  IF COALESCE(_token, '') !~ '^ExponentPushToken\[[A-Za-z0-9_-]{10,}\]$' THEN RAISE EXCEPTION 'Invalid push token'; END IF;
  -- One phone = one account at a time.
  INSERT INTO public.device_tokens (token, user_id, platform, updated_at) VALUES (_token, auth.uid(), left(COALESCE(_platform, ''), 20), now())
  ON CONFLICT (token) DO UPDATE SET user_id = auth.uid(), platform = EXCLUDED.platform, updated_at = now();
END;
$function$;

CREATE OR REPLACE FUNCTION public.unregister_device_token(_token text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  DELETE FROM public.device_tokens WHERE token = _token AND user_id = auth.uid()
$function$;

/* ---------- Grants ---------- */

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.is_conversation_member(uuid)', 'public.is_conversation_member_path(text)', 'public.shared_classes(uuid, uuid)',
    'public.can_message(uuid, uuid)', 'public.message_contacts()', 'public.start_conversation(uuid, uuid)',
    'public.start_conversation_with_student(uuid, text)', 'public.my_conversations()', 'public.my_unread_message_count()',
    'public.send_message(uuid, text, jsonb, uuid)', 'public.mark_conversation_read(uuid)', 'public.set_conversation_archived(uuid, boolean)',
    'public.search_messages(text)', 'public.register_device_token(text, text)', 'public.unregister_device_token(text)']
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;

/* ---------- Attachments (private bucket, members of the conversation only) ---------- */

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('message-files', 'message-files', false, 10485760, ARRAY[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic',
  'application/pdf', 'text/plain',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Members upload message files" ON storage.objects;
CREATE POLICY "Members upload message files" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'message-files' AND public.is_conversation_member_path(name));
DROP POLICY IF EXISTS "Members read message files" ON storage.objects;
CREATE POLICY "Members read message files" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (bucket_id = 'message-files' AND public.is_conversation_member_path(name));
DROP POLICY IF EXISTS "Uploader deletes message files" ON storage.objects;
CREATE POLICY "Uploader deletes message files" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (bucket_id = 'message-files' AND owner_id = auth.uid()::text);

/* ---------- Live updates (row-level security decides who receives what) ---------- */

ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_participants;
ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations;
