-- Dry-run check of assignment submissions and announcement chat reactions. Run in the SQL editor;
-- it always ends with "RESULT: ..." and undoes everything.
-- Expected: empty blocked; turned in (late f); marked done 1; instructor sees 1; outsider sees 0;
--           outsider blocked; reviewed 95; resubmit after review blocked; student notified 1;
--           announcement reaction 1 → 😮; others can't delete; instructor deletes
DO $$
DECLARE
  inst uuid := gen_random_uuid();
  stu uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  cls uuid := gen_random_uuid();
  asg uuid := gen_random_uuid();
  ann uuid := gen_random_uuid();
  am uuid;
  s public.assignment_submissions;
  n int;
  t text;
  msg text := '';
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    (inst, 'sub.teacher@cvsu.edu.ph', '{"full_name":"Teacher, Sub"}'),
    (stu, 'sub.student@cvsu.edu.ph', '{"full_name":"Student, Sub"}'),
    (other, 'sub.other@cvsu.edu.ph', '{"full_name":"Other, Sub"}');
  INSERT INTO public.profiles (id, email, full_name) VALUES
    (inst, 'sub.teacher@cvsu.edu.ph', 'Teacher, Sub'), (stu, 'sub.student@cvsu.edu.ph', 'Student, Sub'), (other, 'sub.other@cvsu.edu.ph', 'Other, Sub')
  ON CONFLICT (id) DO NOTHING;
  ALTER TABLE public.classes DISABLE TRIGGER classes_from_subject_only;
  INSERT INTO public.classes (id, instructor_id, code, title, section) VALUES (cls, inst, 'SUB 101', 'Submissions', 'A');
  INSERT INTO public.class_students (class_id, email, full_name) VALUES (cls, 'sub.student@cvsu.edu.ph', 'Student, Sub');
  INSERT INTO public.assignments (id, class_id, title, description, due_at) VALUES (asg, cls, 'Essay 1', '', now() + interval '1 day');
  INSERT INTO public.announcements (id, class_id, title, message) VALUES (ann, cls, 'Hello', 'Welcome');

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'sub.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.submit_assignment(asg, '[]'::jsonb, '  ');
    msg := msg || 'empty ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'empty blocked; ';
  END;
  s := public.submit_assignment(asg, '[]'::jsonb, 'My essay is in the link: docs.example/essay');
  msg := msg || format('turned in (late %s); ', s.late);
  SELECT count(*) INTO n FROM public.assignment_completions WHERE assignment_id = asg AND student_id = stu;
  msg := msg || format('marked done %s; ', n);
  INSERT INTO public.announcement_messages (announcement_id, message) VALUES (ann, 'Question po') RETURNING id INTO am;
  PERFORM public.react_announcement_message(am, '❤️');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'sub.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.assignment_submissions WHERE assignment_id = asg;
  msg := msg || format('instructor sees %s; ', n);
  PERFORM public.react_announcement_message(am, '😮');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'email', 'sub.other@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.assignment_submissions WHERE assignment_id = asg;
  msg := msg || format('outsider sees %s; ', n);
  BEGIN
    PERFORM public.submit_assignment(asg, '[]'::jsonb, 'hi');
    msg := msg || 'outsider ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'outsider blocked; ';
  END;
  BEGIN
    PERFORM public.delete_announcement_message(am);
    msg := msg || 'outsider delete ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'others can''t delete; ';
  END;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'sub.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  s := public.review_submission(s.id, 95, 'Great work');
  msg := msg || format('reviewed %s; ', s.score);
  SELECT string_agg(emoji, ',') INTO t FROM public.announcement_message_reactions WHERE message_id = am;
  msg := msg || format('announcement reactions %s; ', t);
  PERFORM public.delete_announcement_message(am);
  SELECT count(*) INTO n FROM public.announcement_messages WHERE id = am AND deleted_at IS NOT NULL;
  msg := msg || format('instructor deletes %s; ', n);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'sub.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.submit_assignment(asg, '[]'::jsonb, 'changed');
    msg := msg || 'resubmit after review ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'resubmit after review blocked; ';
  END;
  SELECT count(*) INTO n FROM public.notifications WHERE user_id = stu AND kind = 'submission_review';
  msg := msg || format('student notified %s; ', n);

  -- Activity chat: the student asks, the instructor is notified and answers, the student is notified
  INSERT INTO public.assignment_messages (assignment_id, message) VALUES (asg, 'Pwede po bang PDF?');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'sub.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.notifications WHERE user_id = inst AND kind = 'activity_message';
  msg := msg || format('instructor notified of chat %s; ', n);
  INSERT INTO public.assignment_messages (assignment_id, message) VALUES (asg, 'Yes, PDF is fine.');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'sub.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.notifications WHERE user_id = stu AND kind = 'activity_message';
  msg := msg || format('student notified of reply %s; ', n);
  SELECT count(*) INTO n FROM public.assignment_messages WHERE assignment_id = asg;
  msg := msg || format('student reads chat %s; ', n);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'email', 'sub.other@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.assignment_messages WHERE assignment_id = asg;
  msg := msg || format('outsider reads chat %s', n);

  RAISE EXCEPTION 'RESULT: %', msg;
END $$;
