// Turning in assignment work (students) and reviewing it (instructors). See the
// assignment_submissions migration; the Instructor website uses the same tables and functions.
import { randomUUID } from 'expo-crypto';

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
export type PickedFile = { uri: string; name: string; size?: number | null; mimeType?: string | null };

export const MAX_SUBMISSION_MB = 25;
export const MAX_SUBMISSION_FILES = 10;

function client() {
  if (!supabase) throw new Error('Not connected to the server');
  return supabase;
}
function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

/** The student's own submissions (empty before the database has the table). */
export async function fetchMySubmissions(): Promise<Submission[]> {
  const c = client();
  const { data: auth } = await c.auth.getUser();
  if (!auth.user) return [];
  const { data, error } = await c.from('assignment_submissions').select('*').eq('student_id', auth.user.id);
  return error ? [] : (data as Submission[]);
}

/** Instructor: every submission for one assignment. */
export async function fetchSubmissions(assignmentId: string): Promise<Submission[]> {
  return must(await client().from('assignment_submissions').select('*').eq('assignment_id', assignmentId).order('student_name')) as Submission[];
}

const OK = /^(image\/|application\/pdf|text\/(plain|csv)|application\/(zip|x-zip-compressed|msword|vnd\.ms-excel|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.))/;
const BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', zip: 'application/zip',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const typeOf = (f: PickedFile) => {
  const byExt = BY_EXT[(f.name.split('.').pop() ?? '').toLowerCase()];
  return f.mimeType && OK.test(f.mimeType) ? f.mimeType : byExt ?? '';
};

export function submissionFileProblem(f: PickedFile): string | null {
  if (!typeOf(f)) return `“${f.name}” can’t be turned in. Use a photo, PDF, Word, Excel, PowerPoint, text or ZIP file.`;
  if ((f.size ?? 0) > MAX_SUBMISSION_MB * 1048576) return `“${f.name}” is larger than ${MAX_SUBMISSION_MB} MB.`;
  return null;
}

/** Uploads to my own folder of the assignment (needs internet). */
export async function uploadSubmissionFile(assignmentId: string, f: PickedFile): Promise<SubmissionFile> {
  const c = client();
  const { data: auth } = await c.auth.getUser();
  if (!auth.user) throw new Error('Sign in again.');
  const safe = f.name.replace(/[^\w.-]+/g, '_').slice(-80) || 'file';
  const path = `${assignmentId}/${auth.user.id}/${randomUUID()}-${safe}`;
  const body = await (await fetch(f.uri)).arrayBuffer();
  if (body.byteLength > MAX_SUBMISSION_MB * 1048576) throw new Error(`“${f.name}” is larger than ${MAX_SUBMISSION_MB} MB.`);
  const { error } = await c.storage.from('assignment-submissions').upload(path, body, { contentType: typeOf(f), upsert: false });
  if (error) throw new Error(`“${f.name}” didn’t upload: ${error.message}`);
  return { path, name: f.name, size: f.size ?? body.byteLength, type: typeOf(f) };
}

/** Turns in (or replaces) my work. Files removed from a previous turn-in are deleted. */
export async function submitAssignment(assignmentId: string, files: SubmissionFile[], note: string, previous?: SubmissionFile[]): Promise<Submission> {
  const row = must(await client().rpc('submit_assignment', { _assignment: assignmentId, _files: files, _note: note })) as Submission;
  const gone = (previous ?? []).filter((p) => !files.some((f) => f.path === p.path));
  if (gone.length) await client().storage.from('assignment-submissions').remove(gone.map((g) => g.path)).catch(() => {});
  return row;
}

export async function unsubmitAssignment(assignmentId: string, files: SubmissionFile[]) {
  must(await client().rpc('unsubmit_assignment', { _assignment: assignmentId }));
  if (files.length) await client().storage.from('assignment-submissions').remove(files.map((f) => f.path)).catch(() => {});
}

export async function reviewSubmission(id: string, score: number | null, feedback: string): Promise<Submission> {
  return must(await client().rpc('review_submission', { _submission: id, _score: score, _feedback: feedback })) as Submission;
}

/** Short-lived link to a turned-in file (private bucket: the student and the class instructor). */
export async function submissionFileUrl(f: SubmissionFile): Promise<string> {
  const { data, error } = await client().storage.from('assignment-submissions').createSignedUrl(f.path, 600);
  if (error || !data) throw new Error(error?.message ?? 'Could not open the file');
  return data.signedUrl;
}
