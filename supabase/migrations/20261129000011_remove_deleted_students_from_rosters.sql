-- When a student's account is deleted, take them off the class rosters they were put on automatically
-- (by their section). Otherwise the instructor still counts them (e.g. 6 students) while the
-- administrator only sees the 5 who still have accounts. Students an instructor added by hand stay.

CREATE OR REPLACE FUNCTION public.trg_unenroll_deleted_student()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF COALESCE(OLD.email, '') = '' THEN RETURN OLD; END IF;
  -- Another account with the same email keeps its enrollment.
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id <> OLD.id AND lower(p.email) = lower(OLD.email)) THEN RETURN OLD; END IF;
  DELETE FROM public.class_students cs
  USING public.classes c
  WHERE cs.class_id = c.id AND cs.auto AND c.archived_at IS NULL AND lower(cs.email) = lower(OLD.email);
  RETURN OLD;
END;
$function$;

DROP TRIGGER IF EXISTS unenroll_deleted_student ON public.profiles;
CREATE TRIGGER unenroll_deleted_student AFTER DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_unenroll_deleted_student();

-- Clean up students whose accounts were already deleted.
DELETE FROM public.class_students cs
USING public.classes c
WHERE cs.class_id = c.id AND cs.auto AND c.archived_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.email) = lower(cs.email));
