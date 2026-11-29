-- Online Quiz Generator: quiz settings, Short Answer + answer-checking methods, saved progress
-- with a server-side timer, several attempts, results released by the instructor, and a private
-- bucket for the files instructors import questions from (read by the quiz-import function).
--
-- One quiz_attempts row per student and quiz is still the student's official result (OMR, reports,
-- archives and exports keep working). With several attempts allowed, the latest attempt counts and
-- earlier ones move to quiz_attempts.history.

/* ---------- Quiz settings ---------- */

ALTER TABLE public.quizzes
  ADD COLUMN opens_at timestamptz,
  ADD COLUMN shuffle_questions boolean NOT NULL DEFAULT false,
  ADD COLUMN shuffle_choices boolean NOT NULL DEFAULT false,
  ADD COLUMN question_count integer,
  ADD COLUMN max_attempts integer NOT NULL DEFAULT 1,
  ADD COLUMN show_results boolean NOT NULL DEFAULT true,
  ADD COLUMN results_released_at timestamptz;

ALTER TABLE public.quizzes
  ADD CONSTRAINT quizzes_max_attempts_check CHECK (max_attempts BETWEEN 1 AND 10),
  ADD CONSTRAINT quizzes_question_count_check CHECK (question_count IS NULL OR question_count BETWEEN 1 AND 500),
  ADD CONSTRAINT quizzes_window_check CHECK (opens_at IS NULL OR due_at IS NULL OR opens_at < due_at);

COMMENT ON COLUMN public.quizzes.question_count IS 'Questions each student gets, drawn at random from the quiz (NULL = all).';
COMMENT ON COLUMN public.quizzes.show_results IS 'Students see their score right after submitting; otherwise once results_released_at is set.';

/* ---------- Short answer ---------- */

ALTER TABLE public.quiz_questions DROP CONSTRAINT quiz_questions_type_check;
ALTER TABLE public.quiz_questions ADD CONSTRAINT quiz_questions_type_check CHECK (type = ANY (ARRAY[
  'multiple_choice', 'true_false', 'modified_true_false', 'identification', 'short_answer', 'enumeration', 'essay']));

/* ---------- Attempts ---------- */

ALTER TABLE public.quiz_attempts
  ADD COLUMN attempts_used integer NOT NULL DEFAULT 1,
  ADD COLUMN history jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN attempt_key uuid;

COMMENT ON COLUMN public.quiz_attempts.history IS 'Earlier attempts (score, total, started_at, submitted_at, item_scores); the row itself is the latest.';

/* ---------- Saved progress (one open attempt per student and quiz) ---------- */

CREATE TABLE public.quiz_progress (
  quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  student_id uuid NOT NULL, -- like quiz_attempts.student_id (no foreign key)
  attempt_key uuid NOT NULL DEFAULT gen_random_uuid(),
  attempt_no integer NOT NULL DEFAULT 1,
  question_ids uuid[] NOT NULL,
  choice_orders jsonb NOT NULL DEFAULT '{}'::jsonb,
  responses jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  deadline_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (quiz_id, student_id)
);
ALTER TABLE public.quiz_progress ENABLE ROW LEVEL SECURITY;
-- Read-only for people: start_quiz / save_quiz_progress / submit_quiz_v3 do every write.
CREATE POLICY "Students read own progress" ON public.quiz_progress AS PERMISSIVE FOR SELECT TO authenticated
  USING (student_id = auth.uid() OR public.can_manage_quiz(quiz_id));
REVOKE ALL ON public.quiz_progress FROM anon;
GRANT SELECT ON public.quiz_progress TO authenticated;
GRANT ALL ON public.quiz_progress TO service_role;

/* ---------- Who may take a quiz / see results ---------- */

-- Not before it opens (students can't read the questions early either: "Read questions" uses this).
CREATE OR REPLACE FUNCTION public.can_take_quiz(_quiz_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.quizzes q WHERE q.id = _quiz_id AND q.status = 'published'
                 AND (q.opens_at IS NULL OR q.opens_at <= now()) AND public.is_class_student(q.class_id))
$function$;

CREATE OR REPLACE FUNCTION public.quiz_results_visible(_quiz_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT q.show_results OR q.results_released_at IS NOT NULL FROM public.quizzes q WHERE q.id = _quiz_id), false)
$function$;
REVOKE EXECUTE ON FUNCTION public.quiz_results_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quiz_results_visible(uuid) TO authenticated, service_role;

-- Students read their own score only once results are shown; instructors always.
DROP POLICY "Read attempts" ON public.quiz_attempts;
CREATE POLICY "Read attempts" ON public.quiz_attempts AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.can_manage_quiz(quiz_id) OR (student_id = auth.uid() AND public.quiz_results_visible(quiz_id)));

/** A student's own status for every quiz they can see: submitted? attempts used? in progress? (no scores) */
CREATE OR REPLACE FUNCTION public.my_quiz_status()
 RETURNS TABLE(quiz_id uuid, attempts_used integer, submitted_at timestamptz, needs_grading boolean,
               results_visible boolean, in_progress boolean, deadline_at timestamptz)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT q.id,
         COALESCE(a.attempts_used, 0),
         a.submitted_at,
         COALESCE(a.needs_grading, false),
         q.show_results OR q.results_released_at IS NOT NULL,
         p.quiz_id IS NOT NULL,
         p.deadline_at
  FROM public.quizzes q
  LEFT JOIN public.quiz_attempts a ON a.quiz_id = q.id AND a.student_id = auth.uid()
  LEFT JOIN public.quiz_progress p ON p.quiz_id = q.id AND p.student_id = auth.uid()
  WHERE q.status = 'published' AND public.is_class_student(q.class_id)
$function$;
REVOKE EXECUTE ON FUNCTION public.my_quiz_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_quiz_status() TO authenticated, service_role;

/* ---------- Checking answers ---------- */

-- identification / short_answer: answer.check = exact (default: capitals, spaces, end punctuation ignored),
-- case_sensitive, keywords (every accepted word/phrase must appear) or manual (the instructor gives points).
CREATE OR REPLACE FUNCTION public.score_response(_type text, _points integer, _correct_index integer, _key jsonb, _r jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
  _got integer := 0;
  _max integer := _points;
  _given jsonb;
  _used boolean[];
  _item jsonb;
  _i integer;
  _n integer;
  _check text;
  _text text;
BEGIN
  _r := COALESCE(_r, '{}'::jsonb);
  IF _type = 'multiple_choice' THEN
    IF (_r->>'choice') ~ '^-?[0-9]+$' AND (_r->>'choice')::int = _correct_index THEN _got := _points; END IF;
  ELSIF _type = 'true_false' THEN
    IF jsonb_typeof(_r->'value') = 'boolean' AND (_r->'value') = (_key->'value') THEN _got := _points; END IF;
  ELSIF _type = 'modified_true_false' THEN
    IF jsonb_typeof(_r->'value') = 'boolean' AND (_r->'value') = (_key->'value') THEN
      IF (_key->>'value')::boolean OR public.answer_matches(_r->>'correction', _key->'accepted') THEN _got := _points; END IF;
    END IF;
  ELSIF _type IN ('identification', 'short_answer') THEN
    _check := COALESCE(_key->>'check', 'exact');
    _text := regexp_replace(trim(COALESCE(_r->>'text', '')), '\s+', ' ', 'g');
    IF _check = 'manual' THEN
      RETURN jsonb_build_object('points', 0, 'max', _points, 'pending', _text <> '');
    ELSIF _check = 'case_sensitive' THEN
      IF _text <> '' AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(_key->'accepted', '[]'::jsonb)) a
                                 WHERE regexp_replace(trim(a), '\s+', ' ', 'g') = _text) THEN _got := _points; END IF;
    ELSIF _check = 'keywords' THEN
      IF public.norm_answer(_text) <> '' AND jsonb_array_length(COALESCE(_key->'accepted', '[]'::jsonb)) > 0
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(_key->'accepted') a
                         WHERE position(public.norm_answer(a) IN public.norm_answer(_text)) = 0) THEN _got := _points; END IF;
    ELSE
      IF public.answer_matches(_text, _key->'accepted') THEN _got := _points; END IF;
    END IF;
  ELSIF _type = 'enumeration' THEN
    _given := CASE WHEN jsonb_typeof(_r->'items') = 'array' THEN _r->'items' ELSE '[]'::jsonb END;
    _n := jsonb_array_length(_given);
    _used := array_fill(false, ARRAY[GREATEST(_n, 1)]);
    _max := jsonb_array_length(COALESCE(_key->'items', '[]'::jsonb));
    FOR _item IN SELECT * FROM jsonb_array_elements(COALESCE(_key->'items', '[]'::jsonb)) LOOP
      FOR _i IN 1.._n LOOP
        IF NOT _used[_i] AND public.answer_matches(_given->>(_i - 1), _item) THEN
          _used[_i] := true;
          _got := _got + 1;
          EXIT;
        END IF;
      END LOOP;
    END LOOP;
  ELSIF _type = 'essay' THEN
    RETURN jsonb_build_object('points', 0, 'max', _points, 'pending', trim(COALESCE(_r->>'text', '')) <> '');
  END IF;
  RETURN jsonb_build_object('points', _got, 'max', _max, 'pending', false);
END;
$function$;

/** Questions the instructor scores by hand: essays and manually checked identification / short answers. */
CREATE OR REPLACE FUNCTION public.is_manual_question(_type text, _key jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT _type = 'essay' OR (_type IN ('identification', 'short_answer') AND COALESCE(_key->>'check', 'exact') = 'manual')
$function$;
REVOKE EXECUTE ON FUNCTION public.is_manual_question(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_manual_question(text, jsonb) TO authenticated, service_role;

/* ---------- Saving a quiz ---------- */

CREATE OR REPLACE FUNCTION public.save_quiz(_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _id uuid := (_payload->>'id')::uuid;
  _class uuid := (_payload->>'class_id')::uuid;
  _old public.quizzes;
  _q jsonb;
  _pos integer := 0;
  _qid uuid;
  _type text;
  _answer jsonb;
  _points integer;
  _count integer;
  _check text;
  _seen text[] := '{}';
  _key text;
  _dupe integer;
  _kind text := CASE WHEN _payload->>'kind' = 'exam' THEN 'exam' ELSE 'quiz' END;
  _due timestamptz := NULLIF(_payload->>'due_at', '')::timestamptz;
  _opens timestamptz;
  _shuffle_q boolean;
  _shuffle_c boolean;
  _qcount integer;
  _attempts integer;
  _show boolean;
  _total_q integer;
BEGIN
  IF NOT public.is_class_instructor(_class) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  SELECT * INTO _old FROM public.quizzes WHERE id = _id;
  IF FOUND AND _old.class_id <> _class THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  -- Settings missing from the payload keep their saved value (older app versions don't send them).
  _opens := CASE WHEN _payload ? 'opens_at' THEN NULLIF(_payload->>'opens_at', '')::timestamptz ELSE _old.opens_at END;
  _shuffle_q := CASE WHEN _payload ? 'shuffle_questions' THEN COALESCE((_payload->>'shuffle_questions')::boolean, false) ELSE COALESCE(_old.shuffle_questions, false) END;
  _shuffle_c := CASE WHEN _payload ? 'shuffle_choices' THEN COALESCE((_payload->>'shuffle_choices')::boolean, false) ELSE COALESCE(_old.shuffle_choices, false) END;
  _qcount := CASE WHEN _payload ? 'question_count' THEN NULLIF(_payload->>'question_count', '')::int ELSE _old.question_count END;
  _attempts := CASE WHEN _payload ? 'max_attempts' THEN COALESCE((_payload->>'max_attempts')::int, 1) ELSE COALESCE(_old.max_attempts, 1) END;
  _show := CASE WHEN _payload ? 'show_results' THEN COALESCE((_payload->>'show_results')::boolean, true) ELSE COALESCE(_old.show_results, true) END;

  IF trim(COALESCE(_payload->>'title', '')) = '' THEN RAISE EXCEPTION 'Give the quiz a title.'; END IF;
  IF COALESCE((_payload->>'time_limit_minutes')::int, 30) NOT BETWEEN 1 AND 600 THEN RAISE EXCEPTION 'Time limit must be between 1 and 600 minutes.'; END IF;
  IF COALESCE((_payload->>'passing_score')::int, 70) NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'Passing score must be between 0 and 100%%.'; END IF;
  IF _attempts NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'Attempts must be between 1 and 10.'; END IF;
  IF _qcount IS NOT NULL AND _qcount < 1 THEN RAISE EXCEPTION 'Questions per student must be at least 1 (or leave it empty for all).'; END IF;
  IF _opens IS NOT NULL AND _due IS NOT NULL AND _opens >= _due THEN RAISE EXCEPTION 'The quiz must open before its deadline.'; END IF;

  IF EXISTS (SELECT 1 FROM public.quiz_attempts WHERE quiz_id = _id) THEN
    -- Questions are locked once students have answered; only details, settings and status change.
    SELECT count(*) INTO _total_q FROM public.quiz_questions WHERE quiz_id = _id;
    IF _qcount IS NOT NULL AND _qcount > _total_q THEN RAISE EXCEPTION 'Questions per student (%) is more than the % questions in this quiz.', _qcount, _total_q; END IF;
    UPDATE public.quizzes SET
      title = trim(_payload->>'title'),
      description = COALESCE(_payload->>'description', ''),
      due_at = _due,
      time_limit_minutes = COALESCE((_payload->>'time_limit_minutes')::int, 30),
      passing_score = COALESCE((_payload->>'passing_score')::int, 70),
      status = COALESCE(_payload->>'status', 'draft'),
      kind = _kind,
      opens_at = _opens, shuffle_questions = _shuffle_q, shuffle_choices = _shuffle_c,
      question_count = _qcount, max_attempts = _attempts, show_results = _show
    WHERE id = _id;
    RETURN _id;
  END IF;

  INSERT INTO public.quizzes (id, class_id, title, description, due_at, time_limit_minutes, passing_score, status, kind,
                              opens_at, shuffle_questions, shuffle_choices, question_count, max_attempts, show_results)
  VALUES (_id, _class, trim(_payload->>'title'), COALESCE(_payload->>'description', ''), _due,
          COALESCE((_payload->>'time_limit_minutes')::int, 30),
          COALESCE((_payload->>'passing_score')::int, 70),
          COALESCE(_payload->>'status', 'draft'), _kind,
          _opens, _shuffle_q, _shuffle_c, _qcount, _attempts, _show)
  ON CONFLICT (id) DO UPDATE SET
    title = EXCLUDED.title, description = EXCLUDED.description, due_at = EXCLUDED.due_at,
    time_limit_minutes = EXCLUDED.time_limit_minutes, passing_score = EXCLUDED.passing_score,
    status = EXCLUDED.status, kind = EXCLUDED.kind,
    opens_at = EXCLUDED.opens_at, shuffle_questions = EXCLUDED.shuffle_questions, shuffle_choices = EXCLUDED.shuffle_choices,
    question_count = EXCLUDED.question_count, max_attempts = EXCLUDED.max_attempts, show_results = EXCLUDED.show_results;

  DELETE FROM public.quiz_questions WHERE quiz_id = _id;
  FOR _q IN SELECT * FROM jsonb_array_elements(COALESCE(_payload->'questions', '[]'::jsonb)) LOOP
    _pos := _pos + 1;
    _type := COALESCE(_q->>'type', 'multiple_choice');
    _answer := COALESCE(_q->'answer', '{}'::jsonb);
    _points := GREATEST(1, LEAST(100, COALESCE((_q->>'points')::int, 1)));
    _count := 1;
    IF trim(COALESCE(_q->>'prompt', '')) = '' THEN
      RAISE EXCEPTION 'Question % has no text', _pos;
    END IF;
    -- The same question twice is almost always a copy-paste or import slip.
    _key := trim(regexp_replace(lower(_q->>'prompt'), '[^[:alnum:]]+', ' ', 'g'));
    _dupe := array_position(_seen, _key);
    IF _dupe IS NOT NULL THEN
      RAISE EXCEPTION 'Question % is the same as question %. Remove one of them.', _pos, _dupe;
    END IF;
    _seen := _seen || _key;
    IF _type = 'multiple_choice' THEN
      IF jsonb_array_length(COALESCE(_q->'choices', '[]'::jsonb)) < 2 THEN RAISE EXCEPTION 'Question %: add at least two choices', _pos; END IF;
      IF jsonb_array_length(_q->'choices') > 8 THEN RAISE EXCEPTION 'Question %: at most 8 choices', _pos; END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(_q->'choices') c WHERE trim(c) = '') THEN RAISE EXCEPTION 'Question %: a choice is empty', _pos; END IF;
      IF COALESCE((_q->>'correct_index')::int, -1) NOT BETWEEN 0 AND jsonb_array_length(_q->'choices') - 1 THEN
        RAISE EXCEPTION 'Question %: mark which choice is correct', _pos;
      END IF;
    ELSIF _type IN ('true_false', 'modified_true_false') THEN
      IF jsonb_typeof(_answer->'value') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Question %: mark it True or False', _pos; END IF;
      IF _type = 'modified_true_false' AND NOT (_answer->>'value')::boolean AND jsonb_array_length(COALESCE(_answer->'accepted', '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'Question %: give the word that makes the statement true', _pos;
      END IF;
    ELSIF _type IN ('identification', 'short_answer') THEN
      _check := COALESCE(NULLIF(_answer->>'check', ''),
                         CASE WHEN _type = 'short_answer' AND jsonb_array_length(COALESCE(_answer->'accepted', '[]'::jsonb)) = 0 THEN 'manual' ELSE 'exact' END);
      IF _check NOT IN ('exact', 'case_sensitive', 'keywords', 'manual') THEN RAISE EXCEPTION 'Question %: unknown checking method', _pos; END IF;
      IF _check <> 'manual' AND jsonb_array_length(COALESCE(_answer->'accepted', '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'Question %: give the correct answer (or check it manually)', _pos;
      END IF;
      _answer := jsonb_set(_answer, '{check}', to_jsonb(_check));
    ELSIF _type = 'enumeration' THEN
      _count := jsonb_array_length(COALESCE(_answer->'items', '[]'::jsonb));
      IF _count = 0 THEN RAISE EXCEPTION 'Question %: list the expected items', _pos; END IF;
      _points := _count; -- one point per item
    ELSIF _type <> 'essay' THEN
      RAISE EXCEPTION 'Question %: unknown question type', _pos;
    END IF;

    INSERT INTO public.quiz_questions (quiz_id, position, prompt, choices, type, points, item_count)
    VALUES (_id, _pos, trim(_q->>'prompt'),
            CASE WHEN _type = 'multiple_choice' THEN ARRAY(SELECT trim(c) FROM jsonb_array_elements_text(_q->'choices') c) ELSE '{}'::text[] END,
            _type, _points, _count)
    RETURNING id INTO _qid;
    INSERT INTO public.quiz_answer_keys (question_id, quiz_id, correct_index, answer)
    VALUES (_qid, _id, CASE WHEN _type = 'multiple_choice' THEN (_q->>'correct_index')::int END, _answer);
  END LOOP;

  IF _qcount IS NOT NULL AND _qcount > _pos THEN
    RAISE EXCEPTION 'Questions per student (%) is more than the % questions in this quiz.', _qcount, _pos;
  END IF;
  IF COALESCE(_payload->>'status', 'draft') = 'published' AND _pos = 0 THEN
    RAISE EXCEPTION 'Add at least one question before publishing.';
  END IF;
  -- Open attempts were built from the old questions.
  DELETE FROM public.quiz_progress WHERE quiz_id = _id;
  RETURN _id;
END;
$function$;

/* ---------- Taking a quiz ---------- */

CREATE OR REPLACE FUNCTION public.quiz_progress_json(_p public.quiz_progress)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  SELECT jsonb_build_object(
    'attempt_key', _p.attempt_key, 'attempt_no', _p.attempt_no, 'question_ids', to_jsonb(_p.question_ids),
    'choice_orders', _p.choice_orders, 'responses', _p.responses,
    'started_at', _p.started_at, 'deadline_at', _p.deadline_at, 'server_now', now())
$function$;
REVOKE EXECUTE ON FUNCTION public.quiz_progress_json(public.quiz_progress) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quiz_progress_json(public.quiz_progress) TO authenticated, service_role;

/**
 * Starts (or resumes) the student's attempt: picks the questions (random subset / order when set),
 * the order of choices, and the deadline (time limit, never past the quiz deadline). Re-opening the
 * quiz resumes the same attempt with the same timer and saved answers.
 */
CREATE OR REPLACE FUNCTION public.start_quiz(_quiz_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _q public.quizzes;
  _att public.quiz_attempts;
  _p public.quiz_progress;
  _ids uuid[];
  _orders jsonb := '{}'::jsonb;
BEGIN
  IF NOT public.can_take_quiz(_quiz_id) THEN
    RAISE EXCEPTION 'This quiz is not available to you';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quiz:' || _quiz_id::text || ':' || _uid::text));
  SELECT * INTO _q FROM public.quizzes WHERE id = _quiz_id;
  SELECT * INTO _p FROM public.quiz_progress WHERE quiz_id = _quiz_id AND student_id = _uid;
  IF FOUND THEN
    RETURN public.quiz_progress_json(_p);
  END IF;

  SELECT * INTO _att FROM public.quiz_attempts WHERE quiz_id = _quiz_id AND student_id = _uid;
  IF FOUND THEN
    IF _att.attempts_used >= _q.max_attempts THEN
      RAISE EXCEPTION 'You have used all % attempt(s) for this quiz.', _q.max_attempts;
    END IF;
    IF _att.needs_grading THEN
      RAISE EXCEPTION 'Wait until your instructor finishes checking your last attempt before trying again.';
    END IF;
  END IF;
  IF _q.due_at IS NOT NULL AND now() >= _q.due_at THEN
    RAISE EXCEPTION 'The deadline for this quiz has passed.';
  END IF;

  SELECT array_agg(s.id ORDER BY CASE WHEN _q.shuffle_questions THEN random() ELSE s.position::float8 END)
    INTO _ids
    FROM (SELECT qq.id, qq.position FROM public.quiz_questions qq WHERE qq.quiz_id = _quiz_id
          ORDER BY CASE WHEN _q.question_count IS NOT NULL THEN random() ELSE qq.position::float8 END
          LIMIT COALESCE(_q.question_count, 100000)) s;
  IF _ids IS NULL THEN
    RAISE EXCEPTION 'This quiz has no questions yet.';
  END IF;
  IF _q.shuffle_choices THEN
    SELECT COALESCE(jsonb_object_agg(qq.id::text,
             (SELECT jsonb_agg(g.i - 1 ORDER BY random()) FROM generate_series(1, cardinality(qq.choices)) g(i))), '{}'::jsonb)
      INTO _orders
      FROM public.quiz_questions qq
      WHERE qq.id = ANY(_ids) AND qq.type = 'multiple_choice' AND cardinality(qq.choices) > 1;
  END IF;

  INSERT INTO public.quiz_progress (quiz_id, student_id, attempt_no, question_ids, choice_orders, started_at, deadline_at)
  VALUES (_quiz_id, _uid, COALESCE(_att.attempts_used, 0) + 1, _ids, _orders, now(),
          LEAST(now() + make_interval(mins => _q.time_limit_minutes), COALESCE(_q.due_at, 'infinity'::timestamptz)))
  RETURNING * INTO _p;
  RETURN public.quiz_progress_json(_p);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.start_quiz(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_quiz(uuid) TO authenticated, service_role;

/** Saves the answers so far ({ "<question id>": response }). Refused after the time is up. */
CREATE OR REPLACE FUNCTION public.save_quiz_progress(_quiz_id uuid, _attempt_key uuid, _responses jsonb)
 RETURNS timestamptz
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _p public.quiz_progress;
BEGIN
  IF jsonb_typeof(_responses) IS DISTINCT FROM 'object' OR length(_responses::text) > 200000 THEN
    RAISE EXCEPTION 'Answers could not be saved (invalid or too long).';
  END IF;
  SELECT * INTO _p FROM public.quiz_progress WHERE quiz_id = _quiz_id AND student_id = auth.uid() AND attempt_key = _attempt_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This attempt was already submitted.';
  END IF;
  IF now() > _p.deadline_at + interval '1 minute' THEN
    RAISE EXCEPTION 'Time is up for this attempt.';
  END IF;
  -- Only answers to this attempt's own questions are kept.
  UPDATE public.quiz_progress SET
    responses = COALESCE((SELECT jsonb_object_agg(k, v) FROM jsonb_each(_responses) e(k, v)
                          WHERE k = ANY(_p.question_ids::text[]) AND jsonb_typeof(v) = 'object'), '{}'::jsonb),
    updated_at = now()
  WHERE quiz_id = _quiz_id AND student_id = auth.uid();
  RETURN now();
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.save_quiz_progress(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_quiz_progress(uuid, uuid, jsonb) TO authenticated, service_role;

/**
 * Submits an attempt: { "<question id>": response }. Scores it on the server and records it as the
 * student's result (the latest attempt counts; earlier ones go to history). Sending the same attempt
 * twice (e.g. an offline retry) changes nothing. After the deadline (plus a short grace) the answers
 * saved in time are scored instead of the late ones. Returns { attempt, results_visible }; the
 * attempt is left out while the instructor hides results.
 */
CREATE OR REPLACE FUNCTION public.submit_quiz_v3(_quiz_id uuid, _attempt_key uuid, _responses jsonb, _started_at timestamptz DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _quiz public.quizzes;
  _row public.quiz_attempts;
  _had boolean;
  _p public.quiz_progress;
  _has_p boolean;
  _ids uuid[];
  _start timestamptz;
  _q record;
  _r jsonb;
  _s jsonb;
  _scores jsonb := '[]'::jsonb;
  _score integer := 0;
  _total integer := 0;
  _pending boolean := false;
  _legacy integer[] := '{}';
  _ordered jsonb := '[]'::jsonb;
  _name text;
  _visible boolean;
BEGIN
  IF NOT public.can_take_quiz(_quiz_id) THEN
    RAISE EXCEPTION 'This quiz is not available to you';
  END IF;
  IF _attempt_key IS NULL THEN RAISE EXCEPTION 'Missing attempt'; END IF;
  IF jsonb_typeof(_responses) IS DISTINCT FROM 'object' THEN _responses := '{}'::jsonb; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('quiz:' || _quiz_id::text || ':' || _uid::text));
  SELECT * INTO _quiz FROM public.quizzes WHERE id = _quiz_id;
  _visible := _quiz.show_results OR _quiz.results_released_at IS NOT NULL;

  SELECT * INTO _row FROM public.quiz_attempts WHERE quiz_id = _quiz_id AND student_id = _uid;
  _had := FOUND;
  IF _had AND (_row.attempt_key = _attempt_key OR _row.attempts_used >= _quiz.max_attempts) THEN
    RETURN jsonb_build_object('attempt', CASE WHEN _visible THEN to_jsonb(_row) END, 'results_visible', _visible, 'already', true);
  END IF;
  IF _had AND _row.needs_grading THEN
    RAISE EXCEPTION 'Wait until your instructor finishes checking your last attempt before trying again.';
  END IF;

  SELECT * INTO _p FROM public.quiz_progress WHERE quiz_id = _quiz_id AND student_id = _uid;
  _has_p := FOUND;
  IF _has_p AND _p.attempt_key <> _attempt_key THEN
    RAISE EXCEPTION 'This attempt is no longer active. Open the quiz again.';
  END IF;
  IF _has_p THEN
    _ids := _p.question_ids;
    _start := _p.started_at;
    IF now() > _p.deadline_at + interval '2 minutes' THEN
      _responses := _p.responses; -- too late: only what was saved in time counts
    END IF;
  ELSE
    -- Started offline (no server attempt): every question, in order.
    SELECT array_agg(id ORDER BY position) INTO _ids FROM public.quiz_questions WHERE quiz_id = _quiz_id;
    _start := LEAST(COALESCE(_started_at, now()), now());
  END IF;

  FOR _q IN
    SELECT q.id, q.position, q.type, q.points, k.correct_index, k.answer, q.id = ANY(_ids) AS assigned
    FROM public.quiz_questions q JOIN public.quiz_answer_keys k ON k.question_id = q.id
    WHERE q.quiz_id = _quiz_id ORDER BY q.position
  LOOP
    _r := CASE WHEN _q.assigned THEN _responses->(_q.id::text) END;
    IF _r IS NULL OR jsonb_typeof(_r) <> 'object' THEN _r := '{}'::jsonb; END IF;
    -- Stored in question order (one entry per question) like earlier attempts.
    _ordered := _ordered || jsonb_build_array(_r);
    _legacy := _legacy || CASE WHEN _q.type = 'multiple_choice' AND (_r->>'choice') ~ '^-?[0-9]+$' THEN (_r->>'choice')::int ELSE -1 END;
    CONTINUE WHEN NOT _q.assigned;
    _s := public.score_response(_q.type, _q.points, _q.correct_index, _q.answer, _r);
    _scores := _scores || jsonb_build_object('question_id', _q.id, 'points', _s->'points', 'max', _s->'max', 'pending', _s->'pending');
    _score := _score + (_s->>'points')::int;
    _total := _total + (_s->>'max')::int;
    _pending := _pending OR (_s->>'pending')::boolean;
  END LOOP;

  IF _had THEN
    UPDATE public.quiz_attempts SET
      history = history || jsonb_build_array(jsonb_build_object('attempt', attempts_used, 'score', score, 'total', total,
                  'started_at', started_at, 'submitted_at', submitted_at, 'item_scores', item_scores, 'feedback', feedback)),
      attempts_used = attempts_used + 1,
      answers = _legacy, responses = _ordered, item_scores = _scores, needs_grading = _pending,
      score = _score, total = _total, started_at = _start, submitted_at = now(),
      graded_at = NULL, feedback = '', attempt_key = _attempt_key
    WHERE id = _row.id
    RETURNING * INTO _row;
    PERFORM public.log_activity('assessment', 'Quiz retaken', _quiz.title, _score || ' / ' || _total, _uid);
  ELSE
    SELECT full_name INTO _name FROM public.profiles WHERE id = _uid;
    INSERT INTO public.quiz_attempts (quiz_id, student_id, student_name, student_email, answers, responses, item_scores,
                                      needs_grading, score, total, started_at, attempts_used, attempt_key)
    VALUES (_quiz_id, _uid, COALESCE(_name, ''), public.current_email(), _legacy, _ordered, _scores,
            _pending, _score, _total, _start, 1, _attempt_key)
    RETURNING * INTO _row;
  END IF;
  DELETE FROM public.quiz_progress WHERE quiz_id = _quiz_id AND student_id = _uid;
  RETURN jsonb_build_object('attempt', CASE WHEN _visible THEN to_jsonb(_row) END, 'results_visible', _visible, 'already', false);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.submit_quiz_v3(uuid, uuid, jsonb, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_quiz_v3(uuid, uuid, jsonb, timestamptz) TO authenticated, service_role;

-- Older app versions still call submit_quiz_v2: same scoring, but it must not reveal hidden results.
CREATE OR REPLACE FUNCTION public.submit_quiz_v2(_quiz_id uuid, _responses jsonb, _started_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS quiz_attempts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _row public.quiz_attempts;
  _q record;
  _r jsonb;
  _s jsonb;
  _scores jsonb := '[]'::jsonb;
  _score integer := 0;
  _total integer := 0;
  _pending boolean := false;
  _legacy integer[] := '{}';
  _name text;
BEGIN
  IF NOT public.can_take_quiz(_quiz_id) THEN
    RAISE EXCEPTION 'This quiz is not available to you';
  END IF;
  SELECT * INTO _row FROM public.quiz_attempts WHERE quiz_id = _quiz_id AND student_id = auth.uid();
  IF NOT FOUND THEN
    IF jsonb_typeof(_responses) <> 'array' THEN _responses := '[]'::jsonb; END IF;
    FOR _q IN
      SELECT q.id, q.position, q.type, q.points, k.correct_index, k.answer
      FROM public.quiz_questions q JOIN public.quiz_answer_keys k ON k.question_id = q.id
      WHERE q.quiz_id = _quiz_id ORDER BY q.position
    LOOP
      _r := _responses->(_q.position - 1);
      IF _r IS NULL OR jsonb_typeof(_r) <> 'object' THEN _r := '{}'::jsonb; END IF;
      _s := public.score_response(_q.type, _q.points, _q.correct_index, _q.answer, _r);
      _scores := _scores || jsonb_build_object('question_id', _q.id, 'points', _s->'points', 'max', _s->'max', 'pending', _s->'pending');
      _score := _score + (_s->>'points')::int;
      _total := _total + (_s->>'max')::int;
      _pending := _pending OR (_s->>'pending')::boolean;
      _legacy := _legacy || CASE WHEN _q.type = 'multiple_choice' AND (_r->>'choice') ~ '^-?[0-9]+$' THEN (_r->>'choice')::int ELSE -1 END;
    END LOOP;
    SELECT full_name INTO _name FROM public.profiles WHERE id = auth.uid();
    INSERT INTO public.quiz_attempts (quiz_id, student_id, student_name, student_email, answers, responses, item_scores, needs_grading, score, total, started_at)
    VALUES (_quiz_id, auth.uid(), COALESCE(_name, ''), public.current_email(), _legacy, _responses, _scores, _pending, _score, _total, _started_at)
    RETURNING * INTO _row;
    DELETE FROM public.quiz_progress WHERE quiz_id = _quiz_id AND student_id = auth.uid();
  END IF;
  IF NOT public.quiz_results_visible(_quiz_id) THEN
    _row.score := 0;
    _row.item_scores := '[]'::jsonb;
    _row.needs_grading := true; -- shown as "being checked" by older apps
    _row.feedback := '';
  END IF;
  RETURN _row;
END;
$function$;

/* ---------- Grading and releasing results ---------- */

CREATE OR REPLACE FUNCTION public.grade_attempt(_attempt_id uuid, _scores jsonb, _feedback text DEFAULT ''::text)
 RETURNS quiz_attempts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _row public.quiz_attempts;
  _new jsonb := '[]'::jsonb;
  _it jsonb;
  _qid text;
  _given integer;
  _quiz public.quizzes;
BEGIN
  SELECT * INTO _row FROM public.quiz_attempts WHERE id = _attempt_id;
  IF NOT FOUND OR NOT public.can_manage_quiz(_row.quiz_id) THEN
    RAISE EXCEPTION 'Only the class instructor can grade this';
  END IF;
  FOR _it IN SELECT * FROM jsonb_array_elements(_row.item_scores) LOOP
    _qid := _it->>'question_id';
    IF _scores ? _qid AND EXISTS (SELECT 1 FROM public.quiz_questions q JOIN public.quiz_answer_keys k ON k.question_id = q.id
                                  WHERE q.id = _qid::uuid AND public.is_manual_question(q.type, k.answer)) THEN
      _given := (_scores->>_qid)::int;
      IF _given < 0 OR _given > (_it->>'max')::int THEN
        RAISE EXCEPTION 'Points must be between 0 and %', _it->>'max';
      END IF;
      _it := _it || jsonb_build_object('points', _given, 'pending', false);
    END IF;
    _new := _new || _it;
  END LOOP;
  UPDATE public.quiz_attempts SET
    item_scores = _new,
    score = (SELECT COALESCE(sum((x->>'points')::int), 0) FROM jsonb_array_elements(_new) x),
    needs_grading = EXISTS (SELECT 1 FROM jsonb_array_elements(_new) x WHERE (x->>'pending')::boolean),
    graded_at = now(),
    feedback = trim(COALESCE(_feedback, ''))
  WHERE id = _attempt_id
  RETURNING * INTO _row;
  SELECT * INTO _quiz FROM public.quizzes WHERE id = _row.quiz_id;
  -- While results are hidden the student hears about it when the instructor releases them.
  IF NOT _row.needs_grading AND (_quiz.show_results OR _quiz.results_released_at IS NOT NULL) THEN
    PERFORM public.notify(_row.student_id, 'grade', 'Your answers were graded', _quiz.title || ': ' || _row.score || ' / ' || _row.total, _quiz.class_id, _quiz.id);
  END IF;
  PERFORM public.log_activity('assessment', 'Answers graded', COALESCE(NULLIF(_row.student_name, ''), _row.student_email) || ' · ' || _quiz.title, _row.score || ' / ' || _row.total);
  RETURN _row;
END;
$function$;

/** Shows (or hides again) the results of a quiz whose results are not shown right away. */
CREATE OR REPLACE FUNCTION public.set_quiz_results_released(_quiz_id uuid, _released boolean)
 RETURNS timestamptz
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _quiz public.quizzes;
  _a record;
BEGIN
  IF NOT public.can_manage_quiz(_quiz_id) THEN
    RAISE EXCEPTION 'Only the class instructor can release results';
  END IF;
  SELECT * INTO _quiz FROM public.quizzes WHERE id = _quiz_id;
  IF _released AND _quiz.results_released_at IS NULL THEN
    UPDATE public.quizzes SET results_released_at = now() WHERE id = _quiz_id;
    IF NOT _quiz.show_results THEN
      FOR _a IN SELECT student_id FROM public.quiz_attempts WHERE quiz_id = _quiz_id LOOP
        PERFORM public.notify(_a.student_id, 'grade', 'Quiz results are out', 'You can now see your score for “' || _quiz.title || '”.', _quiz.class_id, _quiz.id);
      END LOOP;
    END IF;
    PERFORM public.log_activity('assessment', 'Results released', _quiz.title, 'Released');
  ELSIF NOT _released THEN
    UPDATE public.quizzes SET results_released_at = NULL WHERE id = _quiz_id;
  END IF;
  RETURN (SELECT results_released_at FROM public.quizzes WHERE id = _quiz_id);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.set_quiz_results_released(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_quiz_results_released(uuid, boolean) TO authenticated, service_role;

/* ---------- Files instructors import questions from ---------- */

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('quiz-imports', 'quiz-imports', false, 10485760, ARRAY[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv', 'application/csv', 'application/vnd.ms-excel', 'text/plain'])
ON CONFLICT (id) DO NOTHING;

-- Each instructor uses only their own folder: quiz-imports/<user id>/<file>.
DROP POLICY IF EXISTS "Instructors upload quiz imports" ON storage.objects;
CREATE POLICY "Instructors upload quiz imports" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'quiz-imports' AND (storage.foldername(name))[1] = auth.uid()::text AND public.is_approved_instructor(auth.uid()));
DROP POLICY IF EXISTS "Instructors read own quiz imports" ON storage.objects;
CREATE POLICY "Instructors read own quiz imports" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (bucket_id = 'quiz-imports' AND (storage.foldername(name))[1] = auth.uid()::text);
DROP POLICY IF EXISTS "Instructors delete own quiz imports" ON storage.objects;
CREATE POLICY "Instructors delete own quiz imports" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (bucket_id = 'quiz-imports' AND (storage.foldername(name))[1] = auth.uid()::text);
