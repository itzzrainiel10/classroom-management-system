-- Activities close at their deadline: after it, students can no longer turn in, update or unsubmit
-- their work. The instructor reopens an activity by editing it and moving the deadline later.

/**
 * Turns in (or replaces) my work: files already uploaded to my folder (max 10, 25 MB each) and an
 * optional note. Closed after the deadline (the instructor reopens it by moving the deadline later).
 * Not allowed once reviewed.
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
  IF _a.due_at IS NOT NULL AND now() > _a.due_at THEN
    RAISE EXCEPTION 'The deadline has passed, so this activity is closed. Ask your instructor to reopen it.';
  END IF;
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

/** Takes back my submission (before it is reviewed and before the deadline). Its files are removed by the app. */
CREATE OR REPLACE FUNCTION public.unsubmit_assignment(_assignment uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _cur public.assignment_submissions;
  _a public.assignments;
BEGIN
  SELECT * INTO _a FROM public.assignments WHERE id = _assignment;
  IF _a.due_at IS NOT NULL AND now() > _a.due_at THEN
    RAISE EXCEPTION 'The deadline has passed, so this activity is closed. Ask your instructor to reopen it.';
  END IF;
  SELECT * INTO _cur FROM public.assignment_submissions WHERE assignment_id = _assignment AND student_id = auth.uid();
  IF NOT FOUND THEN RETURN; END IF;
  IF _cur.reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'Your instructor already reviewed this.'; END IF;
  DELETE FROM public.assignment_submissions WHERE id = _cur.id;
  DELETE FROM public.assignment_completions WHERE assignment_id = _assignment AND student_id = auth.uid();
END;
$function$;
