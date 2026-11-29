-- Students can also message their classmates (anyone enrolled with them in an active class).
-- A classmates conversation keeps the two students in student_id / instructor_id (smaller id first)
-- so the "one conversation per pair" rule still holds; kind says which sort it is. Instructors never
-- see classmates' conversations, and classmates don't see each other's email or student number.
-- Also: new activities (assignments) need a deadline.

ALTER TABLE public.conversations ADD COLUMN kind text NOT NULL DEFAULT 'instructor' CHECK (kind IN ('instructor', 'classmates'));
ALTER TABLE public.conversations DROP CONSTRAINT IF EXISTS conversations_check;
ALTER TABLE public.conversations ADD CONSTRAINT conversations_check CHECK (student_id <> instructor_id);

/** Active classes two students are both enrolled in. */
CREATE OR REPLACE FUNCTION public.classmate_classes(_a uuid, _b uuid)
 RETURNS TABLE(class_id uuid, code text, title text, section text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT c.id, c.code, c.title, c.section
  FROM public.classes c
  JOIN public.class_students ca ON ca.class_id = c.id
  JOIN public.profiles pa ON pa.id = _a AND lower(trim(pa.email)) = lower(trim(ca.email))
  JOIN public.class_students cb ON cb.class_id = c.id
  JOIN public.profiles pb ON pb.id = _b AND lower(trim(pb.email)) = lower(trim(cb.email))
  WHERE c.archived_at IS NULL AND _a <> _b
  ORDER BY c.code, c.section
$function$;

CREATE OR REPLACE FUNCTION public.can_message_classmate(_a uuid, _b uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.classmate_classes(_a, _b))
     AND EXISTS (SELECT 1 FROM public.profiles WHERE id = _a AND status = 'active')
     AND EXISTS (SELECT 1 FROM public.profiles WHERE id = _b AND status = 'active')
     AND NOT public.has_role(_a, 'instructor') AND NOT public.has_role(_b, 'instructor')
$function$;

CREATE OR REPLACE FUNCTION public.conversation_can_send(_cv public.conversations)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN _cv.kind = 'classmates' THEN public.can_message_classmate(_cv.student_id, _cv.instructor_id)
              ELSE public.can_message(_cv.student_id, _cv.instructor_id) END
$function$;

CREATE OR REPLACE FUNCTION public.conversation_classes(_cv public.conversations)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('class_id', s.class_id, 'code', s.code, 'title', s.title, 'section', s.section)), '[]'::jsonb)
  FROM (SELECT * FROM public.shared_classes(_cv.student_id, _cv.instructor_id) WHERE _cv.kind = 'instructor'
        UNION ALL
        SELECT * FROM public.classmate_classes(_cv.student_id, _cv.instructor_id) WHERE _cv.kind = 'classmates') s
$function$;

/** Opens (or creates) the one conversation with this person: your instructor/student, or a classmate. */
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
  _kind text := 'instructor';
  _id uuid;
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  IF public.can_message(_me, _other) THEN
    _student := _me; _instructor := _other;
  ELSIF public.can_message(_other, _me) THEN
    _student := _other; _instructor := _me;
  ELSIF public.can_message_classmate(_me, _other) THEN
    _kind := 'classmates';
    _student := LEAST(_me, _other); _instructor := GREATEST(_me, _other);
  ELSE
    RAISE EXCEPTION 'You can only message your instructors, your classmates, or the students in your classes.';
  END IF;
  IF _class_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.shared_classes(_student, _instructor) s WHERE _kind = 'instructor' AND s.class_id = _class_id
       UNION ALL SELECT 1 FROM public.classmate_classes(_student, _instructor) s WHERE _kind = 'classmates' AND s.class_id = _class_id) THEN
    _class_id := NULL;
  END IF;

  INSERT INTO public.conversations (student_id, instructor_id, class_id, kind)
  VALUES (_student, _instructor, _class_id, _kind)
  ON CONFLICT (student_id, instructor_id) DO UPDATE SET class_id = COALESCE(public.conversations.class_id, EXCLUDED.class_id)
  RETURNING id INTO _id;
  INSERT INTO public.conversation_participants (conversation_id, user_id, role)
  VALUES (_id, _student, 'student'), (_id, _instructor, CASE WHEN _kind = 'classmates' THEN 'student' ELSE 'instructor' END)
  ON CONFLICT (conversation_id, user_id) DO NOTHING;
  UPDATE public.conversation_participants SET archived_at = NULL WHERE conversation_id = _id AND user_id = _me;
  RETURN _id;
END;
$function$;

/**
 * People you can message: students get their instructors and classmates; instructors their students.
 * Classmates are listed by name and section only (no email or student number).
 */
CREATE OR REPLACE FUNCTION public.message_contacts()
 RETURNS TABLE(user_id uuid, full_name text, role text, email text, student_number text, section_name text, classes jsonb, conversation_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT p.id, lower(trim(p.email)) AS email FROM public.profiles p WHERE p.id = auth.uid() AND p.status = 'active'),
  pairs AS (
    -- I am the student: my instructors
    SELECT c.instructor_id AS other, 'instructor'::text AS role, c.id AS class_id, c.code, c.title, c.section
    FROM me JOIN public.class_students cs ON lower(trim(cs.email)) = me.email
    JOIN public.classes c ON c.id = cs.class_id AND c.archived_at IS NULL AND c.instructor_id <> me.id
    UNION ALL
    -- I am the student: my classmates
    SELECT p.id, 'classmate', c.id, c.code, c.title, c.section
    FROM me JOIN public.class_students cs ON lower(trim(cs.email)) = me.email
    JOIN public.classes c ON c.id = cs.class_id AND c.archived_at IS NULL AND c.instructor_id <> me.id
    JOIN public.class_students other ON other.class_id = c.id AND lower(trim(other.email)) <> me.email
    JOIN public.profiles p ON lower(trim(p.email)) = lower(trim(other.email)) AND p.id <> me.id
    WHERE NOT public.has_role(me.id, 'instructor') AND NOT public.has_role(p.id, 'instructor')
    UNION ALL
    -- I am the instructor: my students
    SELECT p.id, 'student', c.id, c.code, c.title, c.section
    FROM me JOIN public.classes c ON c.instructor_id = me.id AND c.archived_at IS NULL
    JOIN public.class_students cs ON cs.class_id = c.id
    JOIN public.profiles p ON lower(trim(p.email)) = lower(trim(cs.email)) AND p.id <> me.id
  )
  SELECT pr.id,
         COALESCE(NULLIF(btrim(pr.full_name), ''), CASE WHEN x.role = 'classmate' THEN 'Classmate' ELSE pr.email END),
         x.role,
         CASE WHEN x.role = 'classmate' THEN '' ELSE pr.email END,
         CASE WHEN x.role = 'student' THEN COALESCE(pr.student_number, '') ELSE '' END,
         CASE WHEN x.role IN ('student', 'classmate') THEN COALESCE((SELECT s.name FROM public.sections s WHERE s.id = pr.section_id), '') ELSE '' END,
         jsonb_agg(DISTINCT jsonb_build_object('class_id', x.class_id, 'code', x.code, 'title', x.title, 'section', x.section)),
         (SELECT cv.id FROM public.conversations cv
           WHERE (cv.student_id = auth.uid() AND cv.instructor_id = pr.id) OR (cv.instructor_id = auth.uid() AND cv.student_id = pr.id))
  FROM (SELECT DISTINCT * FROM pairs) x
  JOIN public.profiles pr ON pr.id = x.other AND pr.status = 'active'
  WHERE x.other IS NOT NULL
  GROUP BY pr.id, pr.full_name, pr.email, pr.student_number, pr.section_id, x.role
  ORDER BY CASE x.role WHEN 'instructor' THEN 0 WHEN 'student' THEN 1 ELSE 2 END, 2
$function$;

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
  IF NOT public.conversation_can_send(_cv) THEN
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

DROP FUNCTION public.my_conversations();
CREATE OR REPLACE FUNCTION public.my_conversations()
 RETURNS TABLE(id uuid, kind text, other_id uuid, other_name text, other_role text, other_email text, other_student_number text, other_section text,
               class_label text, classes jsonb, last_message_at timestamptz, last_message_preview text, last_sender_id uuid,
               unread integer, archived boolean, other_last_read_at timestamptz, can_send boolean, created_at timestamptz)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT cv.id,
         cv.kind,
         o.user_id,
         COALESCE(NULLIF(btrim(op.full_name), ''), op.email, 'Unknown'),
         o.role,
         CASE WHEN cv.kind = 'classmates' THEN '' ELSE COALESCE(op.email, '') END,
         CASE WHEN o.role = 'student' AND cv.kind <> 'classmates' THEN COALESCE(op.student_number, '') ELSE '' END,
         CASE WHEN o.role = 'student' THEN COALESCE((SELECT s.name FROM public.sections s WHERE s.id = op.section_id), '') ELSE '' END,
         COALESCE((SELECT c.code || CASE WHEN c.section <> '' THEN ' · ' || c.section ELSE '' END FROM public.classes c WHERE c.id = cv.class_id), ''),
         public.conversation_classes(cv),
         cv.last_message_at,
         cv.last_message_preview,
         cv.last_sender_id,
         (SELECT count(*)::int FROM public.messages m
           WHERE m.conversation_id = cv.id AND m.sender_id <> auth.uid() AND m.deleted_at IS NULL AND m.created_at > COALESCE(me.last_read_at, '-infinity'::timestamptz)),
         me.archived_at IS NOT NULL,
         o.last_read_at,
         public.conversation_can_send(cv),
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

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.classmate_classes(uuid, uuid)', 'public.can_message_classmate(uuid, uuid)',
    'public.conversation_can_send(public.conversations)', 'public.conversation_classes(public.conversations)', 'public.my_conversations()']
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;

/* ---------- Activities (assignments) need a deadline from now on ---------- */
-- NOT VALID: existing activities without one are left as they are; every new or edited one must have it.
ALTER TABLE public.assignments ADD CONSTRAINT assignments_due_required CHECK (due_at IS NOT NULL) NOT VALID;
