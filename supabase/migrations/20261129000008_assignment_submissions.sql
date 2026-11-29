-- Students turn in their work for an assignment (files and/or a note); the class instructor sees
-- every submission, opens the files and gives a score and feedback. Turning in also marks the
-- assignment done on the student's To do list.

CREATE TABLE public.assignment_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  class_id uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  student_name text NOT NULL DEFAULT '',
  student_email text NOT NULL DEFAULT '',
  files jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(files) = 'array'),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  late boolean NOT NULL DEFAULT false,
  -- Review by the instructor
  score integer CHECK (score IS NULL OR score BETWEEN 0 AND 100),
  feedback text NOT NULL DEFAULT '' CHECK (length(feedback) <= 2000),
  reviewed_at timestamptz,
  UNIQUE (assignment_id, student_id)
);
CREATE INDEX assignment_submissions_assignment ON public.assignment_submissions (assignment_id);
CREATE INDEX assignment_submissions_student ON public.assignment_submissions (student_id);

ALTER TABLE public.assignment_submissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own or class submissions" ON public.assignment_submissions AS PERMISSIVE FOR SELECT TO authenticated
  USING (student_id = auth.uid() OR public.is_class_instructor(class_id) OR public.is_admin());
REVOKE ALL ON public.assignment_submissions FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.assignment_submissions FROM authenticated;
GRANT SELECT ON public.assignment_submissions TO authenticated;
GRANT ALL ON public.assignment_submissions TO service_role;

/* ---------- Files: assignment-submissions/<assignment id>/<student id>/<file> ---------- */

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('assignment-submissions', 'assignment-submissions', false, 26214400, ARRAY[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic',
  'application/pdf', 'text/plain', 'text/csv', 'application/zip', 'application/x-zip-compressed',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
ON CONFLICT (id) DO NOTHING;

/** The class of the assignment a storage path belongs to (NULL when the path isn't valid). */
CREATE OR REPLACE FUNCTION public.submission_path_class(_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN (SELECT class_id FROM public.assignments WHERE id = split_part(_name, '/', 1)::uuid);
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.submission_path_class(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submission_path_class(text) TO authenticated, service_role;

-- A student uploads into their own folder of an assignment of their class; the instructor reads.
DROP POLICY IF EXISTS "Students upload own submission files" ON storage.objects;
CREATE POLICY "Students upload own submission files" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'assignment-submissions' AND split_part(name, '/', 2) = auth.uid()::text
              AND public.is_class_student(public.submission_path_class(name)));
DROP POLICY IF EXISTS "Students and instructors read submission files" ON storage.objects;
CREATE POLICY "Students and instructors read submission files" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (bucket_id = 'assignment-submissions'
         AND (split_part(name, '/', 2) = auth.uid()::text OR public.is_class_instructor(public.submission_path_class(name)) OR public.is_admin()));
DROP POLICY IF EXISTS "Students delete own submission files" ON storage.objects;
CREATE POLICY "Students delete own submission files" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (bucket_id = 'assignment-submissions' AND split_part(name, '/', 2) = auth.uid()::text);

/* ---------- Turning in ---------- */

/**
 * Turns in (or replaces) my work: files already uploaded to my folder (max 10, 25 MB each) and an
 * optional note. After the deadline it is accepted but marked late. Not allowed once reviewed.
 */
CREATE OR REPLACE FUNCTION public.submit_assignment(_assignment uuid, _files jsonb DEFAULT '[]'::jsonb, _note text DEFAULT '')
 RETURNS public.assignment_submissions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _me uuid := auth.uid();
  _a public.assignments;
  _cur public.assignment_submissions;
  _row public.assignment_submissions;
  _f jsonb;
  _clean jsonb := '[]'::jsonb;
  _text text := btrim(regexp_replace(COALESCE(_note, ''), '[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]', '', 'g'));
  _name text;
  _email text;
  _instructor uuid;
  _cls public.classes;
BEGIN
  SELECT * INTO _a FROM public.assignments WHERE id = _assignment;
  IF NOT FOUND OR NOT public.is_class_student(_a.class_id) THEN RAISE EXCEPTION 'This assignment is not available to you.'; END IF;
  SELECT * INTO _cur FROM public.assignment_submissions WHERE assignment_id = _assignment AND student_id = _me;
  IF FOUND AND _cur.reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'Your instructor already reviewed this. Ask them if you need to change it.'; END IF;
  IF length(_text) > 2000 THEN RAISE EXCEPTION 'The note can be up to 2000 characters.'; END IF;
  IF jsonb_typeof(COALESCE(_files, '[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'Invalid files'; END IF;
  IF jsonb_array_length(COALESCE(_files, '[]'::jsonb)) > 10 THEN RAISE EXCEPTION 'Turn in up to 10 files.'; END IF;
  FOR _f IN SELECT * FROM jsonb_array_elements(COALESCE(_files, '[]'::jsonb)) LOOP
    IF jsonb_typeof(_f) <> 'object' OR COALESCE(_f->>'path', '') NOT LIKE _assignment::text || '/' || _me::text || '/%' OR (_f->>'path') LIKE '%..%' THEN
      RAISE EXCEPTION 'Invalid file';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'assignment-submissions' AND o.name = _f->>'path') THEN
      RAISE EXCEPTION 'A file didn’t finish uploading. Try again.';
    END IF;
    _clean := _clean || jsonb_build_array(jsonb_build_object(
      'path', _f->>'path',
      'name', left(regexp_replace(COALESCE(_f->>'name', 'file'), '[\u0000-\u001F/\\]', '', 'g'), 120),
      'size', COALESCE((_f->>'size')::bigint, 0),
      'type', left(COALESCE(_f->>'type', ''), 100)));
  END LOOP;
  IF jsonb_array_length(_clean) = 0 AND _text = '' THEN RAISE EXCEPTION 'Add a file or write a note to turn in.'; END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), email), email INTO _name, _email FROM public.profiles WHERE id = _me;
  INSERT INTO public.assignment_submissions (assignment_id, class_id, student_id, student_name, student_email, files, note, submitted_at, late)
  VALUES (_assignment, _a.class_id, _me, COALESCE(_name, ''), COALESCE(_email, ''), _clean, _text, now(), _a.due_at IS NOT NULL AND now() > _a.due_at)
  ON CONFLICT (assignment_id, student_id) DO UPDATE SET
    files = EXCLUDED.files, note = EXCLUDED.note, submitted_at = EXCLUDED.submitted_at, late = EXCLUDED.late,
    student_name = EXCLUDED.student_name, student_email = EXCLUDED.student_email
  RETURNING * INTO _row;

  -- Done on the To do list.
  INSERT INTO public.assignment_completions (assignment_id, student_id) VALUES (_assignment, _me) ON CONFLICT (assignment_id, student_id) DO NOTHING;

  SELECT * INTO _cls FROM public.classes WHERE id = _a.class_id;
  PERFORM public.notify(_cls.instructor_id, 'submission',
    CASE WHEN _cur.id IS NULL THEN 'New submission' ELSE 'Submission updated' END,
    COALESCE(_name, 'A student') || ' turned in “' || _a.title || '”' || CASE WHEN _row.late THEN ' (late)' ELSE '' END || ' · ' || _cls.code,
    _a.class_id, _assignment);
  RETURN _row;
END;
$function$;

/** Takes back my submission (before it is reviewed). Its files are removed by the app. */
CREATE OR REPLACE FUNCTION public.unsubmit_assignment(_assignment uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _cur public.assignment_submissions;
BEGIN
  SELECT * INTO _cur FROM public.assignment_submissions WHERE assignment_id = _assignment AND student_id = auth.uid();
  IF NOT FOUND THEN RETURN; END IF;
  IF _cur.reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'Your instructor already reviewed this.'; END IF;
  DELETE FROM public.assignment_submissions WHERE id = _cur.id;
  DELETE FROM public.assignment_completions WHERE assignment_id = _assignment AND student_id = auth.uid();
END;
$function$;

/** Instructor: score (0–100, optional) and feedback; the student is notified. NULL score + empty feedback clears the review. */
CREATE OR REPLACE FUNCTION public.review_submission(_submission uuid, _score integer, _feedback text)
 RETURNS public.assignment_submissions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _row public.assignment_submissions;
  _title text;
  _text text := btrim(COALESCE(_feedback, ''));
BEGIN
  SELECT * INTO _row FROM public.assignment_submissions WHERE id = _submission;
  IF NOT FOUND OR NOT public.is_class_instructor(_row.class_id) THEN RAISE EXCEPTION 'Only the class instructor can review this.'; END IF;
  IF _score IS NOT NULL AND _score NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'The score must be between 0 and 100.'; END IF;
  IF length(_text) > 2000 THEN RAISE EXCEPTION 'Feedback can be up to 2000 characters.'; END IF;
  UPDATE public.assignment_submissions SET score = _score, feedback = _text,
    reviewed_at = CASE WHEN _score IS NULL AND _text = '' THEN NULL ELSE now() END
  WHERE id = _submission RETURNING * INTO _row;
  IF _row.reviewed_at IS NOT NULL THEN
    SELECT title INTO _title FROM public.assignments WHERE id = _row.assignment_id;
    PERFORM public.notify(_row.student_id, 'submission_review', 'Your work was reviewed',
      '“' || COALESCE(_title, 'Assignment') || '”' || CASE WHEN _score IS NOT NULL THEN ': ' || _score || '/100' ELSE '' END, _row.class_id, _row.assignment_id);
  END IF;
  RETURN _row;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.submit_assignment(uuid, jsonb, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.unsubmit_assignment(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.review_submission(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_assignment(uuid, jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.unsubmit_assignment(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.review_submission(uuid, integer, text) TO authenticated, service_role;

ALTER PUBLICATION supabase_realtime ADD TABLE public.assignment_submissions;
