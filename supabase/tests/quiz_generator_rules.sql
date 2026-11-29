-- Dry-run check of the quiz generator rules (settings, attempts, saved progress, hidden results,
-- checking methods). Run in the SQL editor; it always ends with "RESULT: ..." and undoes everything.
-- Expected:
--   dupes blocked; empty choice blocked; opens<due enforced;
--   not open: start blocked; subset 2 of 3; resume same key; save ok;
--   score 3/4 (mc ok, tf ok, keywords ok, case-sensitive wrong); manual pending true;
--   hidden: attempt not returned, student reads 0 rows, status shows 1 attempt;
--   retake blocked while pending; graded -> retake ok; attempt 2 counts, history 1;
--   replay same key changes nothing; 3rd attempt blocked (max 2);
--   released: student reads 1 row; outsider start blocked
DO $$
DECLARE
  inst uuid := '00000000-0000-0000-0000-0000000000a2';
  stu uuid := '00000000-0000-0000-0000-0000000000b2';
  cls uuid := gen_random_uuid();
  qz uuid := gen_random_uuid();
  qz2 uuid := gen_random_uuid();
  ids uuid[];
  s jsonb; s2 jsonb; res jsonb;
  k1 uuid; k2 uuid;
  n int; msg text := '';
  att public.quiz_attempts;
  q_mc uuid; q_tf uuid; q_kw uuid; q_cs uuid; q_man uuid;
  answers jsonb;
BEGIN
  ALTER TABLE public.classes DISABLE TRIGGER classes_from_subject_only;
  INSERT INTO public.classes (id, instructor_id, code, title, section) VALUES (cls, inst, 'ITEC 117', 'Quiz Generator Test', 'Dash 9');
  INSERT INTO public.class_students (class_id, email, full_name) VALUES (cls, 'gen.student@cvsu.edu.ph', 'Student, Gen');

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'gen.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);

  -- Validation
  BEGIN
    PERFORM public.save_quiz(json_build_object('id', gen_random_uuid(), 'class_id', cls, 'title', 'Dupes', 'questions', json_build_array(
      json_build_object('type', 'identification', 'prompt', 'Capital of PH?', 'answer', json_build_object('accepted', json_build_array('Manila'))),
      json_build_object('type', 'identification', 'prompt', 'capital of  ph', 'answer', json_build_object('accepted', json_build_array('Manila')))))::jsonb);
    msg := msg || 'dupes ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'dupes blocked; ';
  END;
  BEGIN
    PERFORM public.save_quiz(json_build_object('id', gen_random_uuid(), 'class_id', cls, 'title', 'Empty choice', 'questions', json_build_array(
      json_build_object('prompt', 'Pick', 'choices', json_build_array('a', ' '), 'correct_index', 0)))::jsonb);
    msg := msg || 'empty choice ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'empty choice blocked; ';
  END;
  BEGIN
    PERFORM public.save_quiz(json_build_object('id', gen_random_uuid(), 'class_id', cls, 'title', 'Window', 'opens_at', now() + interval '2 days', 'due_at', now() + interval '1 day', 'questions', json_build_array(
      json_build_object('type', 'essay', 'prompt', 'Why?')))::jsonb);
    msg := msg || 'opens>due ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'opens<due enforced; ';
  END;

  -- Not open yet
  PERFORM public.save_quiz(json_build_object('id', qz2, 'class_id', cls, 'title', 'Later', 'status', 'published', 'opens_at', now() + interval '1 day',
    'questions', json_build_array(json_build_object('type', 'true_false', 'prompt', 'Sky is blue', 'answer', json_build_object('value', true))))::jsonb);

  -- Main quiz: 5 questions, 4 per student would be random; use all for scoring, then a subset quiz.
  PERFORM public.save_quiz(json_build_object('id', qz, 'class_id', cls, 'title', 'Generator', 'status', 'published', 'max_attempts', 2,
    'show_results', false, 'shuffle_questions', true, 'shuffle_choices', true, 'time_limit_minutes', 30,
    'questions', json_build_array(
      json_build_object('type', 'multiple_choice', 'prompt', 'HTML stands for?', 'choices', json_build_array('Hyper Text Markup Language', 'Home Tool'), 'correct_index', 0),
      json_build_object('type', 'true_false', 'prompt', 'CSS styles pages.', 'answer', json_build_object('value', true)),
      json_build_object('type', 'short_answer', 'prompt', 'What does <meta> give?', 'answer', json_build_object('accepted', json_build_array('information', 'browser'), 'check', 'keywords')),
      json_build_object('type', 'identification', 'prompt', 'Language of the web (exact capitals)', 'answer', json_build_object('accepted', json_build_array('JavaScript'), 'check', 'case_sensitive')),
      json_build_object('type', 'short_answer', 'prompt', 'Describe your project.')))::jsonb);
  SELECT id INTO q_mc FROM public.quiz_questions WHERE quiz_id = qz AND position = 1;
  SELECT id INTO q_tf FROM public.quiz_questions WHERE quiz_id = qz AND position = 2;
  SELECT id INTO q_kw FROM public.quiz_questions WHERE quiz_id = qz AND position = 3;
  SELECT id INTO q_cs FROM public.quiz_questions WHERE quiz_id = qz AND position = 4;
  SELECT id INTO q_man FROM public.quiz_questions WHERE quiz_id = qz AND position = 5;

  -- Student
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'gen.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.start_quiz(qz2);
    msg := msg || 'not open: start ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'not open: start blocked; ';
  END;

  s := public.start_quiz(qz);
  k1 := (s->>'attempt_key')::uuid;
  s2 := public.start_quiz(qz);
  msg := msg || format('resume same key %s; ', (s2->>'attempt_key')::uuid = k1);
  msg := msg || format('%s questions assigned; ', jsonb_array_length(s->'question_ids'));
  PERFORM public.save_quiz_progress(qz, k1, jsonb_build_object(q_tf::text, jsonb_build_object('value', true)));
  msg := msg || 'save ok; ';

  answers := jsonb_build_object(
    q_mc::text, jsonb_build_object('choice', 0),
    q_tf::text, jsonb_build_object('value', true),
    q_kw::text, jsonb_build_object('text', 'It gives INFORMATION to the browser.'),
    q_cs::text, jsonb_build_object('text', 'javascript'),
    q_man::text, jsonb_build_object('text', 'A classroom system.'));
  res := public.submit_quiz_v3(qz, k1, answers, now());
  msg := msg || format('hidden: attempt returned %s; ', COALESCE(jsonb_typeof(res->'attempt') = 'object', false));
  SELECT count(*) INTO n FROM public.quiz_attempts WHERE quiz_id = qz;
  msg := msg || format('student reads %s rows; ', n);
  SELECT attempts_used INTO n FROM public.my_quiz_status() WHERE quiz_id = qz;
  msg := msg || format('status shows %s attempt; ', n);

  -- Scores as the instructor sees them
  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'gen.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT * INTO att FROM public.quiz_attempts WHERE quiz_id = qz;
  msg := msg || format('score %s/%s (manual pending %s); ', att.score, att.total - 1, att.needs_grading);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'gen.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.start_quiz(qz);
    msg := msg || 'retake while pending ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || 'retake blocked while pending; ';
  END;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'gen.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  att := public.grade_attempt(att.id, jsonb_build_object(q_man::text, 1), 'ok');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'gen.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  s := public.start_quiz(qz);
  k2 := (s->>'attempt_key')::uuid;
  msg := msg || 'graded -> retake ok; ';
  res := public.submit_quiz_v3(qz, k2, jsonb_build_object(q_mc::text, jsonb_build_object('choice', 1)), now());
  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'gen.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT * INTO att FROM public.quiz_attempts WHERE quiz_id = qz;
  msg := msg || format('attempt %s counts (score %s), history %s; ', att.attempts_used, att.score, jsonb_array_length(att.history));

  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'gen.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  res := public.submit_quiz_v3(qz, k2, answers, now());
  msg := msg || format('replay already=%s; ', res->>'already');
  BEGIN
    PERFORM public.start_quiz(qz);
    msg := msg || '3rd attempt ALLOWED (bad); ';
  EXCEPTION WHEN others THEN msg := msg || '3rd attempt blocked; ';
  END;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'gen.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  PERFORM public.set_quiz_results_released(qz, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'gen.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.quiz_attempts WHERE quiz_id = qz;
  msg := msg || format('released: student reads %s rows; ', n);

  -- Random subset: 2 of 5
  PERFORM set_config('request.jwt.claims', json_build_object('sub', inst, 'email', 'gen.teacher@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  UPDATE public.quizzes SET question_count = 2, max_attempts = 5 WHERE id = qz;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', stu, 'email', 'gen.student@cvsu.edu.ph', 'role', 'authenticated')::text, true);
  s := public.start_quiz(qz);
  msg := msg || format('subset %s of 5; ', jsonb_array_length(s->'question_ids'));

  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'email', 'outsider@x.com', 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.start_quiz(qz);
    msg := msg || 'outsider start ALLOWED (bad)';
  EXCEPTION WHEN others THEN msg := msg || 'outsider start blocked';
  END;

  RAISE EXCEPTION 'RESULT: %', msg;
END $$;
