-- Students can mark an assignment as done (it leaves their To do list). One row per student and
-- assignment; the student adds or removes their own, the class instructor can see who is done.
CREATE TABLE public.assignment_completions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  student_id uuid NOT NULL DEFAULT auth.uid(),
  done_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, student_id)
);
CREATE INDEX assignment_completions_student ON public.assignment_completions (student_id);

ALTER TABLE public.assignment_completions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Students mark own assignments done" ON public.assignment_completions AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    student_id = auth.uid()
    AND public.is_class_student((SELECT a.class_id FROM public.assignments a WHERE a.id = assignment_id))
  );
CREATE POLICY "Read own or class completions" ON public.assignment_completions AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    student_id = auth.uid()
    OR public.is_class_instructor((SELECT a.class_id FROM public.assignments a WHERE a.id = assignment_id))
    OR public.is_admin()
  );
CREATE POLICY "Students undo own completions" ON public.assignment_completions AS PERMISSIVE FOR DELETE TO authenticated
  USING (student_id = auth.uid());

REVOKE ALL ON public.assignment_completions FROM anon;
GRANT SELECT, INSERT, DELETE ON public.assignment_completions TO authenticated;
GRANT ALL ON public.assignment_completions TO service_role;
