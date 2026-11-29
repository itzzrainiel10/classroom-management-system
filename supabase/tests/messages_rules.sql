-- Dry-run check of the private messaging rules. Run in the SQL editor; it always ends with
-- "RESULT: ..." and undoes everything (nothing is saved).
-- Expected (also): after delete student sees 0, listed 0, instructor still sees 3, back: sees 1, listed 1;
-- one reaction per person 1; same again removes 0; cannot delete others; own deleted, body ""
-- Expected (classmates): contacts 2; classmate chat classmates; classmate email hidden 1; instructor reads classmates chat 0
-- Expected: contacts 1; same conversation twice; stranger blocked; send ok; retry stored once;
--           instructor unread 1, notice 1; outsider reads 0 messages; empty blocked;
--           read clears unread 0; second message updates notice (still 1); archived class blocks sending
DO $$
DECLARE
  inst uuid := gen_random_uuid();
  stu uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  mate uuid := gen_random_uuid();
  mconv uuid;
  cls uuid := gen_random_uuid();
  conv uuid;
  conv2 uuid;
  key uuid := gen_random_uuid();
  m public.messages;
  n int;
  msg text := '';
  msg_kind text;
BEGIN
  -- accounts (auth users create their profiles)
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    (inst, 'dm.teacher@cvsu.edu.ph', '{"full_name":"Teacher, DM"}'),
    (stu, 'dm.student@cvsu.edu.ph', '{"full_name":"Student, DM"}'),
    (other, 'dm.other@cvsu.edu.ph', '{"full_name":"Other, DM"}'),
    (mate, 'dm.mate@cvsu.edu.ph', '{"full_name":"Mate, DM"}');
  INSERT INTO public.profiles (id, email, full_name) VALUES
    (inst, 'dm.teacher@cvsu.edu.ph', 'Teacher, DM'), (stu, 'dm.student@cvsu.edu.ph', 'Student, DM'), (other, 'dm.other@cvsu.edu.ph', 'Other, DM'), (mate, 'dm.mate@cvsu.edu.ph', 'Mate, DM')
  ON CONFLICT (id) DO NOTHING;
  ALTER TABLE public.classes DISABLE TRIGGER classes_from_subject_only;
  INSERT INTO public.classes (id, instructor_id, code, title, section) VALUES (cls, inst, 'DM 101', 'Messaging', 'A');
  INSERT INTO public.class_students (class_id, email, full_name) VALUES (cls, 'dm.student@cvsu.edu.ph', 'Student, DM'), (cls, 'dm.mate@cvsu.edu.ph', 'Mate, DM');

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'dm.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.message_contacts();
  msg := msg || format('contacts %s (instructor + classmate); ', n);
  mconv := public.start_conversation(mate, cls);
  PERFORM public.send_message(mconv, 'Kumusta classmate!', '[]'::jsonb, NULL);
  SELECT kind INTO msg_kind FROM public.conversations WHERE id = mconv;
  msg := msg || format('classmate chat %s; ', msg_kind);
  SELECT count(*) INTO n FROM public.message_contacts() WHERE role = 'classmate' AND email = '';
  msg := msg || format('classmate email hidden %s; ', n);
  conv := public.start_conversation(inst, cls);
  conv2 := public.start_conversation(inst, NULL);
  msg := msg || format('same conversation twice %s; ', conv = conv2);
  BEGIN
    PERFORM public.start_conversation(other, NULL);
    msg := msg || 'stranger ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'stranger blocked; ';
  END;
  m := public.send_message(conv, '  Hello po, Sir!  ', '[]'::jsonb, key);
  msg := msg || format('send ok "%s"; ', m.body);
  m := public.send_message(conv, 'Hello po, Sir!', '[]'::jsonb, key);
  SELECT count(*) INTO n FROM public.messages WHERE conversation_id = conv;
  msg := msg || format('retry stored %s; ', n);
  BEGIN
    PERFORM public.send_message(conv, '   ', '[]'::jsonb, NULL);
    msg := msg || 'empty ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'empty blocked; ';
  END;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'dm.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT public.my_unread_message_count() INTO n;
  msg := msg || format('instructor unread %s; ', n);
  SELECT count(*) INTO n FROM public.messages WHERE conversation_id = mconv;
  msg := msg || format('instructor reads classmates chat %s; ', n);
  SELECT count(*) INTO n FROM public.notifications WHERE user_id = inst AND kind = 'direct_message';
  msg := msg || format('notice %s; ', n);
  PERFORM public.mark_conversation_read(conv);
  SELECT public.my_unread_message_count() INTO n;
  msg := msg || format('read clears unread %s; ', n);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'email', 'dm.other@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.messages WHERE conversation_id = conv;
  msg := msg || format('outsider reads %s messages; ', n);
  BEGIN
    PERFORM public.send_message(conv, 'hi', '[]'::jsonb, NULL);
    msg := msg || 'outsider send ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'outsider send blocked; ';
  END;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'dm.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  PERFORM public.send_message(conv, 'One more', '[]'::jsonb, NULL);
  PERFORM public.send_message(conv, 'And another', '[]'::jsonb, NULL);
  -- counted as the instructor (students can't read someone else's notifications)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'dm.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.notifications WHERE user_id = inst AND kind = 'direct_message' AND read_at IS NULL;
  msg := msg || format('unread notices after 2 more %s; ', n);

  -- reactions (as the instructor, on the student's message) and deleting
  PERFORM public.react_message(m.id, '❤️');
  PERFORM public.react_message(m.id, '😆');
  SELECT count(*) INTO n FROM public.message_reactions WHERE message_id = m.id AND emoji IS NOT NULL;
  msg := msg || format('one reaction per person %s; ', n);
  PERFORM public.react_message(m.id, '😆');
  SELECT count(*) INTO n FROM public.message_reactions WHERE message_id = m.id AND emoji IS NOT NULL;
  msg := msg || format('same again removes %s; ', n);
  BEGIN
    PERFORM public.delete_message(m.id);
    msg := msg || 'delete others ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'cannot delete others; ';
  END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'dm.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  m := public.delete_message(m.id);
  msg := msg || format('own deleted, body "%s"; ', m.body);

  -- delete conversation (student's copy only)
  PERFORM public.delete_conversation(conv);
  SELECT count(*) INTO n FROM public.messages WHERE conversation_id = conv;
  msg := msg || format('after delete student sees %s messages; ', n);
  SELECT count(*) INTO n FROM public.my_conversations();
  msg := msg || format('listed %s; ', n);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'dm.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.messages WHERE conversation_id = conv;
  msg := msg || format('instructor still sees %s; ', n);
  PERFORM public.send_message(conv, 'New after delete', '[]'::jsonb, NULL);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'dm.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.messages WHERE conversation_id = conv;
  msg := msg || format('new message brings it back: sees %s, ', n);
  SELECT count(*) INTO n FROM public.my_conversations();
  msg := msg || format('listed %s; ', n);

  RESET role;
  UPDATE public.classes SET archived_at = now() WHERE id = cls;
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    PERFORM public.send_message(conv, 'after the semester', '[]'::jsonb, NULL);
    msg := msg || 'archived class ALLOWED (bad)';
  EXCEPTION WHEN others THEN msg := msg || 'archived class blocks sending';
  END;

  RAISE EXCEPTION 'RESULT: %', msg;
END $$;
