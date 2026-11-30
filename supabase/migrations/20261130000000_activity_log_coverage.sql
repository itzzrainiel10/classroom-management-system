-- The activity log only recorded what existed when the schema was first written. This adds the
-- newer events (turning in work, reviews, deadline changes and reopening, edits and deletions) so
-- the admin Activity log shows what really happens in the mobile app and on the websites.
-- Chat and private message contents are never logged.

/** "Dec 5, 2026 11:59 PM" in Philippine time, for log details. */
CREATE OR REPLACE FUNCTION public.log_time(_t timestamptz)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN _t IS NULL THEN 'no deadline'
    ELSE to_char(_t AT TIME ZONE 'Asia/Manila', 'FMMon FMDD, YYYY FMHH12:MI AM') END
$function$;
REVOKE EXECUTE ON FUNCTION public.log_time(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_time(timestamptz) TO authenticated, service_role;

/* ---------- Posting: the apps call them "activities" now ---------- */

CREATE OR REPLACE FUNCTION public.trg_log_class_content()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'classes' THEN
    PERFORM public.log_activity('class', 'Class created', NEW.code || ' · ' || NEW.title || CASE WHEN NEW.section <> '' THEN ' · ' || NEW.section ELSE '' END);
  ELSIF TG_TABLE_NAME = 'assignments' THEN
    PERFORM public.log_activity('assignment', 'Activity posted',
      NEW.title || ' · ' || COALESCE(public.class_label(NEW.class_id), '') || ' · due ' || public.log_time(NEW.due_at),
      CASE WHEN jsonb_array_length(COALESCE(NEW.attachments, '[]'::jsonb)) > 0
        THEN jsonb_array_length(NEW.attachments) || ' file(s) attached' ELSE 'Posted' END);
  ELSIF TG_TABLE_NAME = 'announcements' THEN
    PERFORM public.log_activity('announcement', 'Announcement posted', NEW.title || ' · ' || COALESCE(public.class_label(NEW.class_id), ''), 'Posted');
  ELSIF TG_TABLE_NAME = 'class_schedules' THEN
    PERFORM public.log_activity('schedule', 'Schedule updated', COALESCE(public.class_label(NEW.class_id), ''));
  END IF;
  RETURN NEW;
END;
$function$;

/* ---------- Activities: edits, deadline changes, reopening, deleting ---------- */

CREATE OR REPLACE FUNCTION public.trg_log_assignment_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _label text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Skip when the whole class is being deleted (that is logged once, as "Class deleted").
    IF NOT EXISTS (SELECT 1 FROM public.classes WHERE id = OLD.class_id) THEN RETURN OLD; END IF;
    PERFORM public.log_activity('assignment', 'Activity deleted', OLD.title || ' · ' || COALESCE(public.class_label(OLD.class_id), ''), 'Deleted');
    RETURN OLD;
  END IF;

  _label := NEW.title || ' · ' || COALESCE(public.class_label(NEW.class_id), '');
  IF NEW.due_at IS DISTINCT FROM OLD.due_at THEN
    IF OLD.due_at IS NOT NULL AND OLD.due_at <= now() AND (NEW.due_at IS NULL OR NEW.due_at > now()) THEN
      PERFORM public.log_activity('assignment', 'Activity reopened', _label, 'Open until ' || public.log_time(NEW.due_at));
    ELSE
      PERFORM public.log_activity('assignment', 'Deadline changed', _label, public.log_time(OLD.due_at) || ' → ' || public.log_time(NEW.due_at));
    END IF;
  END IF;
  IF (NEW.title, NEW.description) IS DISTINCT FROM (OLD.title, OLD.description)
     OR COALESCE(NEW.attachments, '[]'::jsonb) IS DISTINCT FROM COALESCE(OLD.attachments, '[]'::jsonb) THEN
    PERFORM public.log_activity('assignment', 'Activity edited', _label,
      CASE WHEN COALESCE(NEW.attachments, '[]'::jsonb) IS DISTINCT FROM COALESCE(OLD.attachments, '[]'::jsonb)
        THEN 'Files: ' || jsonb_array_length(COALESCE(OLD.attachments, '[]'::jsonb)) || ' → ' || jsonb_array_length(COALESCE(NEW.attachments, '[]'::jsonb))
        ELSE 'Updated' END);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS log_assignment_change ON public.assignments;
CREATE TRIGGER log_assignment_change AFTER UPDATE OR DELETE ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.trg_log_assignment_change();

/* ---------- Turning in work and reviews ---------- */

CREATE OR REPLACE FUNCTION public.trg_log_submission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _r public.assignment_submissions;
  _title text;
  _label text;
BEGIN
  IF TG_OP = 'DELETE' THEN _r := OLD; ELSE _r := NEW; END IF;
  SELECT title INTO _title FROM public.assignments WHERE id = _r.assignment_id;
  -- Removed together with its activity (or class): that deletion is logged instead.
  IF TG_OP = 'DELETE' AND _title IS NULL THEN RETURN OLD; END IF;
  _label := COALESCE(NULLIF(_r.student_name, ''), _r.student_email) || ' · ' || COALESCE(_title, 'Activity') || ' · ' || COALESCE(public.class_label(_r.class_id), '');

  IF TG_OP = 'INSERT' THEN
    PERFORM public.log_activity('assignment', 'Work turned in', _label,
      CASE WHEN NEW.late THEN 'Late' ELSE 'On time' END || ' · ' || jsonb_array_length(NEW.files) || ' file(s)', NEW.student_id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.log_activity('assignment', 'Submission taken back', _label, 'Unsubmitted', OLD.student_id);
  ELSE
    IF (NEW.files, NEW.note, NEW.submitted_at) IS DISTINCT FROM (OLD.files, OLD.note, OLD.submitted_at) THEN
      PERFORM public.log_activity('assignment', 'Submission updated', _label,
        CASE WHEN NEW.late THEN 'Late' ELSE 'On time' END || ' · ' || jsonb_array_length(NEW.files) || ' file(s)', NEW.student_id);
    END IF;
    IF (NEW.score, NEW.feedback, NEW.reviewed_at) IS DISTINCT FROM (OLD.score, OLD.feedback, OLD.reviewed_at) THEN
      IF NEW.reviewed_at IS NULL THEN
        PERFORM public.log_activity('assignment', 'Review cleared', _label, 'To review');
      ELSE
        PERFORM public.log_activity('assignment', CASE WHEN OLD.reviewed_at IS NULL THEN 'Submission reviewed' ELSE 'Review updated' END, _label,
          CASE WHEN NEW.score IS NOT NULL THEN NEW.score || ' / 100' ELSE 'Feedback given' END);
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS log_submissions ON public.assignment_submissions;
CREATE TRIGGER log_submissions AFTER INSERT OR UPDATE OR DELETE ON public.assignment_submissions
  FOR EACH ROW EXECUTE FUNCTION public.trg_log_submission();

/* ---------- Announcements: edits and deleting ---------- */

CREATE OR REPLACE FUNCTION public.trg_log_announcement_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.classes WHERE id = OLD.class_id) THEN RETURN OLD; END IF;
    PERFORM public.log_activity('announcement', 'Announcement deleted', OLD.title || ' · ' || COALESCE(public.class_label(OLD.class_id), ''), 'Deleted');
    RETURN OLD;
  END IF;
  IF (NEW.title, NEW.message) IS DISTINCT FROM (OLD.title, OLD.message) THEN
    PERFORM public.log_activity('announcement', 'Announcement edited', NEW.title || ' · ' || COALESCE(public.class_label(NEW.class_id), ''), 'Updated');
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS log_announcement_change ON public.announcements;
CREATE TRIGGER log_announcement_change AFTER UPDATE OR DELETE ON public.announcements
  FOR EACH ROW EXECUTE FUNCTION public.trg_log_announcement_change();

/* ---------- Quizzes and exams: unpublishing and deleting ---------- */

CREATE OR REPLACE FUNCTION public.trg_log_quiz_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _what text := 'Quiz';
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.kind::text = 'exam' THEN _what := 'Exam'; END IF;
  ELSIF NEW.kind::text = 'exam' THEN
    _what := 'Exam';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.classes WHERE id = OLD.class_id) THEN RETURN OLD; END IF;
    PERFORM public.log_activity('assessment', _what || ' deleted', OLD.title || ' · ' || COALESCE(public.class_label(OLD.class_id), ''), 'Deleted');
    RETURN OLD;
  END IF;
  IF OLD.status = 'published' AND NEW.status <> 'published' THEN
    PERFORM public.log_activity('assessment', _what || ' unpublished', NEW.title || ' · ' || COALESCE(public.class_label(NEW.class_id), ''), 'Draft');
  ELSIF NEW.status = 'published' AND OLD.status = 'published' AND NEW.due_at IS DISTINCT FROM OLD.due_at THEN
    PERFORM public.log_activity('assessment', _what || ' deadline changed', NEW.title || ' · ' || COALESCE(public.class_label(NEW.class_id), ''),
      public.log_time(OLD.due_at) || ' → ' || public.log_time(NEW.due_at));
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS log_quiz_change ON public.quizzes;
CREATE TRIGGER log_quiz_change AFTER UPDATE OF status, due_at OR DELETE ON public.quizzes
  FOR EACH ROW EXECUTE FUNCTION public.trg_log_quiz_change();

/* ---------- Classes: deleting ---------- */

CREATE OR REPLACE FUNCTION public.trg_log_class_deleted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.log_activity('class', 'Class deleted', OLD.code || ' · ' || OLD.title || CASE WHEN OLD.section <> '' THEN ' · ' || OLD.section ELSE '' END, 'Deleted');
  RETURN OLD;
END;
$function$;

DROP TRIGGER IF EXISTS log_class_deleted ON public.classes;
CREATE TRIGGER log_class_deleted BEFORE DELETE ON public.classes
  FOR EACH ROW EXECUTE FUNCTION public.trg_log_class_deleted();

REVOKE EXECUTE ON FUNCTION public.trg_log_assignment_change() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.trg_log_submission() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.trg_log_announcement_change() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.trg_log_quiz_change() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.trg_log_class_deleted() FROM PUBLIC, anon;

-- Old entries use the new wording too, so the log reads the same from top to bottom.
UPDATE public.activity_log SET action = 'Activity posted' WHERE category = 'assignment' AND action = 'Assignment posted';
