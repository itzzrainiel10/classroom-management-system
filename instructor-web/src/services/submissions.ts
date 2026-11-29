// Assignment work turned in by students (same tables and functions as the mobile app).
import { supabase } from './supabase';

export type SubmissionFile = { path: string; name: string; size: number; type: string };
export type Submission = {
  id: string;
  assignment_id: string;
  class_id: string;
  student_id: string;
  student_name: string;
  student_email: string;
  files: SubmissionFile[];
  note: string;
  submitted_at: string;
  late: boolean;
  score: number | null;
  feedback: string;
  reviewed_at: string | null;
};

export async function fetchSubmissions(assignmentId: string): Promise<Submission[]> {
  const { data, error } = await supabase.from('assignment_submissions').select('*').eq('assignment_id', assignmentId).order('student_name');
  if (error) throw new Error(error.message);
  return data as Submission[];
}

/** Score 0–100 (optional) and feedback; the student gets a notification. */
export async function reviewSubmission(id: string, score: number | null, feedback: string): Promise<Submission> {
  const { data, error } = await supabase.rpc('review_submission', { _submission: id, _score: score, _feedback: feedback });
  if (error) throw new Error(error.message);
  return data as Submission;
}

export async function submissionFileUrl(f: SubmissionFile) {
  const { data, error } = await supabase.storage.from('assignment-submissions').createSignedUrl(f.path, 600);
  if (error || !data) throw new Error(error?.message ?? 'Could not open the file');
  return data.signedUrl;
}
