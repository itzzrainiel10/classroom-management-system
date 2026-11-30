import { supabase } from './supabase';

/**
 * Instructor teaching tools on the web: quizzes/exams, assignments, announcements and results.
 * Uses the same tables and server functions as the mobile app (save_quiz, grade_attempt), so the
 * database checks every write: an instructor can only touch classes they teach, answer keys are
 * never readable by students, and scoring happens on the server.
 */

export type ClassRef = { id: string; code: string; title: string; section: string };
export type QuestionType = 'multiple_choice' | 'true_false' | 'modified_true_false' | 'identification' | 'short_answer' | 'enumeration' | 'essay';
export const QUESTION_TYPES: { type: QuestionType; label: string }[] = [
  { type: 'multiple_choice', label: 'Multiple choice' },
  { type: 'true_false', label: 'True or False' },
  { type: 'modified_true_false', label: 'Modified True or False' },
  { type: 'identification', label: 'Identification' },
  { type: 'short_answer', label: 'Short answer' },
  { type: 'enumeration', label: 'Enumeration' },
  { type: 'essay', label: 'Essay' },
];
/** How identification and short answers are checked (answer.check; see score_response). */
export type CheckMethod = 'exact' | 'case_sensitive' | 'keywords' | 'manual';
export const CHECK_METHODS: { value: CheckMethod; label: string; hint: string }[] = [
  { value: 'exact', label: 'Exact match', hint: 'Must match one accepted answer. Capital letters, extra spaces and end punctuation don’t matter.' },
  { value: 'case_sensitive', label: 'Exact match, capitals matter', hint: 'Must match one accepted answer exactly, including capital letters.' },
  { value: 'keywords', label: 'Contains all keywords', hint: 'Correct when the answer contains every keyword listed (separate keywords with /).' },
  { value: 'manual', label: 'I’ll check it myself', hint: 'You give the points under Results, like an essay.' },
];
/** Essays and manually checked answers wait for the instructor's points. */
export const isManual = (type: QuestionType | undefined, answer: AnswerKey | undefined) =>
  type === 'essay' || ((type === 'identification' || type === 'short_answer') && answer?.check === 'manual');
export const typeLabel = (t?: string) => QUESTION_TYPES.find((x) => x.type === (t ?? 'multiple_choice'))?.label ?? 'Multiple choice';

export type AnswerKey = { value?: boolean; accepted?: string[]; items?: string[][]; guide?: string; check?: CheckMethod };
export type ItemScore = { question_id: string; points: number; max: number; pending: boolean };
export type Attempt = {
  id: string;
  quiz_id: string;
  student_id: string;
  student_name: string;
  student_email: string;
  responses: unknown[] | null;
  answers: number[] | null;
  item_scores: ItemScore[] | null;
  needs_grading: boolean | null;
  feedback: string | null;
  score: number;
  total: number;
  started_at: string | null;
  submitted_at: string;
  attempts_used?: number;
  history?: { attempt: number; score: number; total: number; submitted_at: string }[];
};
export type Quiz = {
  id: string;
  class_id: string;
  kind: 'quiz' | 'exam';
  title: string;
  description: string;
  due_at: string | null;
  time_limit_minutes: number;
  passing_score: number;
  status: 'draft' | 'published';
  created_at: string;
  opens_at: string | null;
  shuffle_questions: boolean;
  shuffle_choices: boolean;
  /** Questions each student gets at random (null = all). */
  question_count: number | null;
  max_attempts: number;
  /** Score shown right after submitting; otherwise once results_released_at is set. */
  show_results: boolean;
  results_released_at: string | null;
};
export type QuizRow = Quiz & { class: ClassRef | null; questions: number; enrolled: number; attempts: Attempt[] };
export type Question = { id: string; quiz_id: string; position: number; prompt: string; choices: string[]; type: QuestionType; points: number; item_count: number };
export type KeyedQuestion = Question & { correct_index: number | null; answer: AnswerKey };
/** A file attached to an assignment (stored in the private "assignment-files" bucket). */
export type Attachment = { path: string; name: string; size: number; type: string };
export type Assignment = { id: string; class_id: string; title: string; description: string; due_at: string | null; created_at: string; attachments?: Attachment[] };
export type Announcement = { id: string; class_id: string; title: string; message: string; created_at: string };
export type AnnouncementMessage = {
  id: string;
  announcement_id: string;
  author_id: string;
  author_name: string;
  message: string;
  created_at: string;
  deleted_at?: string | null;
  reactions?: { user_id: string; emoji: string }[];
  heart_count?: number;
  hearted_by_me?: boolean;
};
export type AnnouncementMentionOption = { user_id: string; full_name: string };
export type Student = { id: string; class_id: string; email: string; full_name: string };

type Raw = Record<string, unknown>;
const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};
const count = (v: unknown) => (Array.isArray(v) && v[0] && typeof (v[0] as Raw).count === 'number' ? ((v[0] as Raw).count as number) : 0);

/** Classes this instructor teaches (row-level security returns only their own). */
export async function fetchMyClasses(): Promise<ClassRef[]> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('Not signed in');
  return must(await supabase.from('classes').select('id, code, title, section').eq('instructor_id', auth.user.id).order('code')) as ClassRef[];
}

export async function fetchQuizzes(): Promise<QuizRow[]> {
  const classes = await fetchMyClasses();
  if (!classes.length) return [];
  const rows = must(
    await supabase
      .from('quizzes')
      .select('*, classes(id, code, title, section, class_students(count)), quiz_questions(count), quiz_attempts(*)')
      .in(
        'class_id',
        classes.map((c) => c.id),
      )
      .order('created_at', { ascending: false }),
  ) as Raw[];
  return rows.map((r) => {
    const cls = r.classes as (ClassRef & { class_students: unknown }) | null;
    return {
      ...(r as unknown as Quiz),
      kind: (r.kind as 'quiz' | 'exam') ?? 'quiz',
      class: cls ? { id: cls.id, code: cls.code, title: cls.title, section: cls.section } : null,
      enrolled: cls ? count(cls.class_students) : 0,
      questions: count(r.quiz_questions),
      attempts: ((r.quiz_attempts as Attempt[]) ?? []).sort((a, b) => a.student_name.localeCompare(b.student_name)),
    };
  });
}

export async function fetchQuizForEdit(id: string) {
  const [quiz, questions, keys, attempts] = await Promise.all([
    supabase.from('quizzes').select('*').eq('id', id).maybeSingle(),
    supabase.from('quiz_questions').select('*').eq('quiz_id', id).order('position'),
    supabase.from('quiz_answer_keys').select('question_id, correct_index, answer').eq('quiz_id', id),
    supabase.from('quiz_attempts').select('id', { count: 'exact', head: true }).eq('quiz_id', id),
  ]);
  const k = new Map((must(keys) as { question_id: string; correct_index: number | null; answer: AnswerKey }[]).map((x) => [x.question_id, x]));
  return {
    quiz: must(quiz) as Quiz | null,
    questions: (must(questions) as Question[]).map((q) => ({ ...q, correct_index: k.get(q.id)?.correct_index ?? null, answer: k.get(q.id)?.answer ?? {} })) as KeyedQuestion[],
    answered: (attempts.count ?? 0) > 0,
  };
}

export type QuestionDraft = { type: QuestionType; prompt: string; choices: string[]; points: number; correct_index: number; answer: AnswerKey };
export type QuizDraft = Omit<Quiz, 'created_at' | 'results_released_at'> & { questions: QuestionDraft[] };

/** Creates or updates a quiz/exam with its questions and answer keys (server validates everything). */
export async function saveQuiz(d: QuizDraft) {
  must(await supabase.rpc('save_quiz', { _payload: d }));
}

/** Shows (or hides again) the results of a quiz whose results are not shown right away. */
export async function setResultsReleased(quizId: string, released: boolean) {
  must(await supabase.rpc('set_quiz_results_released', { _quiz_id: quizId, _released: released }));
}

/* ---------- Importing questions (quiz-import function) ---------- */

/** A question read from a file or pasted text, for the instructor to review. */
export type ImportedQuestion = Omit<QuestionDraft, 'correct_index'> & { correct_index: number | null; source: string; warnings: string[] };
export type ImportResult = { questions: ImportedQuestion[]; warnings: string[]; duplicates: string[]; sources: { name: string; questions: number }[] };

export const IMPORT_TYPES = '.pdf,.docx,.xlsx,.csv';
export const IMPORT_MAX_MB = 10;

/** Checks the file before uploading; returns why it can't be used, or null. */
export function importFileProblem(f: File): string | null {
  const ext = (f.name.split('.').pop() ?? '').toLowerCase();
  if (ext === 'doc' || ext === 'xls') return `“${f.name}” uses an old format. Open it and save it as .${ext}x first.`;
  if (!['pdf', 'docx', 'xlsx', 'csv'].includes(ext)) return `“${f.name}” isn’t supported. Use a PDF, Word (.docx), Excel (.xlsx) or CSV file.`;
  if (f.size > IMPORT_MAX_MB * 1048576) return `“${f.name}” is larger than ${IMPORT_MAX_MB} MB.`;
  if (f.size === 0) return `“${f.name}” is empty.`;
  return null;
}

/**
 * Reads questions from pasted text and/or a file. The file goes to the private "quiz-imports" bucket
 * (only its owner can read it) and the server function extracts the questions. Nothing is saved to
 * the quiz: the result is shown for review first. `existing` prompts are skipped as duplicates.
 */
export async function importQuestions(input: { text?: string; file?: File | null; existing?: string[] }): Promise<ImportResult> {
  let file: { path: string; name: string } | null = null;
  if (input.file) {
    const problem = importFileProblem(input.file);
    if (problem) throw new Error(problem);
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) throw new Error('Your sign-in has expired. Sign in again.');
    const ext = (input.file.name.split('.').pop() ?? '').toLowerCase();
    const path = `${auth.user.id}/${crypto.randomUUID()}.${ext}`;
    const type = ext === 'csv' ? 'text/csv' : input.file.type || undefined;
    const up = await supabase.storage.from('quiz-imports').upload(path, input.file, { contentType: type, upsert: false });
    if (up.error) throw new Error(`Could not upload “${input.file.name}”: ${up.error.message}`);
    file = { path, name: input.file.name };
  }
  const { data, error } = await supabase.functions.invoke('quiz-import', { body: { text: input.text ?? '', file, existing: input.existing ?? [] } });
  if (error) {
    // The function answers with { error } for content it can't read: show that message.
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const body = (await ctx.json()) as { error?: string };
        if (body?.error) message = body.error;
      } catch {
        /* keep the generic message */
      }
    }
    if (/Failed to send a request|Function not found|404/i.test(message)) message = 'The question importer isn’t available yet (the quiz-import function has not been deployed).';
    throw new Error(message);
  }
  return data as ImportResult;
}

export async function deleteQuiz(id: string) {
  must(await supabase.from('quizzes').delete().eq('id', id).select('id'));
}

export async function fetchRoster(classId: string): Promise<Student[]> {
  return must(await supabase.from('class_students').select('id, class_id, email, full_name').eq('class_id', classId).order('full_name')) as Student[];
}

/** One student's answers with questions and keys, for grading essays. */
export async function fetchAttempt(attemptId: string) {
  const attempt = must(await supabase.from('quiz_attempts').select('*').eq('id', attemptId).maybeSingle()) as Attempt | null;
  if (!attempt) return null;
  const { questions } = await fetchQuizForEdit(attempt.quiz_id);
  return { attempt, questions };
}

export async function gradeAttempt(attemptId: string, scores: Record<string, number>, feedback: string) {
  must(await supabase.rpc('grade_attempt', { _attempt_id: attemptId, _scores: scores, _feedback: feedback }));
}

/* ---------- Assignments (tasks) & announcements ---------- */

/** An activity with the same counts the mobile app shows: students done, turned in, and enrolled. */
export type AssignmentRow = Assignment & { done: number; turned_in: number; enrolled: number };

export async function fetchPosts(classIds: string[]) {
  if (!classIds.length) return { assignments: [] as AssignmentRow[], announcements: [] as Announcement[] };
  const [a, n, roster] = await Promise.all([
    supabase.from('assignments').select('*').in('class_id', classIds).order('created_at', { ascending: false }),
    supabase.from('announcements').select('*').in('class_id', classIds).order('created_at', { ascending: false }),
    supabase.from('class_students').select('class_id').in('class_id', classIds),
  ]);
  const list = must(a) as Assignment[];
  const enrolled = new Map<string, number>();
  for (const r of must(roster) as { class_id: string }[]) enrolled.set(r.class_id, (enrolled.get(r.class_id) ?? 0) + 1);
  const done = new Map<string, number>();
  const turnedIn = new Map<string, number>();
  if (list.length) {
    const ids = list.map((x) => x.id);
    const [c, s] = await Promise.all([
      supabase.from('assignment_completions').select('assignment_id').in('assignment_id', ids),
      supabase.from('assignment_submissions').select('assignment_id').in('assignment_id', ids),
    ]);
    // Counts are extra: leave them at 0 if a table isn't there yet.
    if (!c.error) for (const r of c.data as { assignment_id: string }[]) done.set(r.assignment_id, (done.get(r.assignment_id) ?? 0) + 1);
    if (!s.error) for (const r of s.data as { assignment_id: string }[]) turnedIn.set(r.assignment_id, (turnedIn.get(r.assignment_id) ?? 0) + 1);
  }
  return {
    assignments: list.map((x) => ({ ...x, done: done.get(x.id) ?? 0, turned_in: turnedIn.get(x.id) ?? 0, enrolled: enrolled.get(x.class_id) ?? 0 })),
    announcements: must(n) as Announcement[],
  };
}

export async function fetchAnnouncementMessages(announcementId: string): Promise<AnnouncementMessage[]> {
  const [messageResult, authResult, reactionResult] = await Promise.all([
    supabase
      .from('announcement_messages')
      .select('id, announcement_id, author_id, author_name, message, created_at, deleted_at')
      .eq('announcement_id', announcementId)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase.auth.getUser(),
    supabase.from('announcement_message_reactions').select('message_id, user_id, emoji').eq('announcement_id', announcementId),
  ]);
  const rows = must(messageResult) as AnnouncementMessage[];
  if (authResult.error) throw new Error(authResult.error.message);
  const reactions = must(reactionResult) as { message_id: string; user_id: string; emoji?: string }[];
  const currentUserId = authResult.data.user?.id;
  const counts = new Map<string, number>();
  const mine = new Set<string>();
  for (const reaction of reactions) {
    counts.set(reaction.message_id, (counts.get(reaction.message_id) ?? 0) + 1);
    if (reaction.user_id === currentUserId) mine.add(reaction.message_id);
  }
  return rows.reverse().map((row) => ({
    ...row,
    heart_count: counts.get(row.id) ?? 0,
    hearted_by_me: mine.has(row.id),
    reactions: reactions.filter((r) => r.message_id === row.id).map((r) => ({ user_id: r.user_id, emoji: r.emoji ?? '❤️' })),
  }));
}

export const REACTIONS = ['❤️', '😆', '😮', '😢', '😡', '👍'] as const;

/** Messenger-style reaction on a class message (the same emoji again, or null, removes it). */
export async function reactAnnouncementMessage(messageId: string, emoji: string | null) {
  must(await supabase.rpc('react_announcement_message', { _message: messageId, _emoji: emoji }));
}

/** Deletes a class message for everyone (its author, or you as the class instructor). */
export async function deleteAnnouncementMessage(messageId: string) {
  must(await supabase.rpc('delete_announcement_message', { _message: messageId }));
}

export async function toggleAnnouncementMessageHeart(announcementId: string, messageId: string, heartedByMe: boolean) {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw new Error(error.message);
  if (!data.user) throw new Error('Sign in to react to messages.');

  const query = supabase.from('announcement_message_reactions');
  if (heartedByMe) {
    must(await query.delete().eq('announcement_id', announcementId).eq('message_id', messageId).eq('user_id', data.user.id).select('message_id'));
    return;
  }
  must(await query.upsert(
    { announcement_id: announcementId, message_id: messageId, user_id: data.user.id },
    { onConflict: 'message_id,user_id', ignoreDuplicates: true },
  ).select('message_id'));
}

/* ---------- Activity questions (same chat, on an activity) ---------- */

export type ThreadKind = 'announcement' | 'activity';
const THREADS = {
  announcement: { table: 'announcement_messages', fk: 'announcement_id', reactions: 'announcement_message_reactions', react: 'react_announcement_message', remove: 'delete_announcement_message' },
  activity: { table: 'assignment_messages', fk: 'assignment_id', reactions: 'assignment_message_reactions', react: 'react_assignment_message', remove: 'delete_assignment_message' },
} as const;
export const threadInfo = (kind: ThreadKind) => THREADS[kind];

export async function fetchThreadMessages(kind: ThreadKind, id: string): Promise<AnnouncementMessage[]> {
  if (kind === 'announcement') return fetchAnnouncementMessages(id);
  const t = THREADS[kind];
  const [rows, rx] = await Promise.all([
    supabase.from(t.table).select(`id, ${t.fk}, author_id, author_name, message, created_at, deleted_at`).eq(t.fk, id).order('created_at', { ascending: false }).limit(100),
    supabase.from(t.reactions).select('message_id, user_id, emoji').eq(t.fk, id),
  ]);
  const list = must(rows) as unknown as (AnnouncementMessage & { assignment_id: string })[];
  const reactions = must(rx) as { message_id: string; user_id: string; emoji: string }[];
  return list.reverse().map((row) => ({
    ...row,
    announcement_id: row.assignment_id,
    reactions: reactions.filter((r) => r.message_id === row.id).map((r) => ({ user_id: r.user_id, emoji: r.emoji })),
  }));
}

export async function sendThreadMessage(kind: ThreadKind, id: string, message: string, mentionedUserIds: string[] = []): Promise<AnnouncementMessage> {
  if (kind === 'announcement') return sendAnnouncementMessage(id, message, mentionedUserIds);
  const row = must(
    await supabase.from('assignment_messages').insert({ assignment_id: id, message: message.trim() }).select('id, assignment_id, author_id, author_name, message, created_at').single(),
  ) as unknown as AnnouncementMessage & { assignment_id: string };
  return { ...row, announcement_id: row.assignment_id };
}

export async function reactThreadMessage(kind: ThreadKind, messageId: string, emoji: string | null) {
  must(await supabase.rpc(THREADS[kind].react, { _message: messageId, _emoji: emoji }));
}

export async function deleteThreadMessage(kind: ThreadKind, messageId: string) {
  must(await supabase.rpc(THREADS[kind].remove, { _message: messageId }));
}

export async function fetchAnnouncementMentionOptions(announcementId: string): Promise<AnnouncementMentionOption[]> {
  return must(await supabase.rpc('announcement_mention_options', { _announcement_id: announcementId })) as AnnouncementMentionOption[];
}

export async function sendAnnouncementMessage(announcementId: string, message: string, mentionedUserIds: string[] = []): Promise<AnnouncementMessage> {
  return must(
    await supabase
      .from('announcement_messages')
      .insert({ announcement_id: announcementId, message: message.trim(), mentioned_user_ids: mentionedUserIds })
      .select('id, announcement_id, author_id, author_name, message, created_at')
      .single(),
  ) as AnnouncementMessage;
}

export const MAX_FILE_MB = 25;
export const ACCEPT_FILES = '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.jpg,.jpeg,.png,.webp,.heic,.gif,.zip';

/**
 * Posts an assignment with optional files. Files are uploaded first to <class>/<assignment>/…;
 * if saving the assignment then fails, the uploaded files are removed again.
 */
export async function postAssignment(v: { class_id: string; title: string; description: string; due_at: string | null }, files: File[] = []) {
  const id = crypto.randomUUID();
  const attachments = await uploadAssignmentFiles(v.class_id, id, files);
  try {
    must(await supabase.from('assignments').insert({ id, ...v, title: v.title.trim(), description: v.description.trim(), attachments }).select('id'));
  } catch (e) {
    await removeAssignmentFiles(attachments);
    throw e;
  }
}

/** Uploads files to <class>/<assignment>/…; if one fails, the ones already uploaded are removed. */
async function uploadAssignmentFiles(classId: string, assignmentId: string, files: File[]): Promise<Attachment[]> {
  const out: Attachment[] = [];
  try {
    for (const f of files) {
      const safe = f.name.replace(/[^\w.-]+/g, '_').slice(-80) || 'file';
      const p = `${classId}/${assignmentId}/${Date.now()}-${safe}`;
      const { error } = await supabase.storage.from('assignment-files').upload(p, f, { contentType: f.type || 'application/octet-stream', upsert: false });
      if (error) throw new Error(`“${f.name}” didn’t upload: ${error.message}`);
      out.push({ path: p, name: f.name, size: f.size, type: f.type });
    }
  } catch (e) {
    await removeAssignmentFiles(out);
    throw e;
  }
  return out;
}

async function removeAssignmentFiles(items: Attachment[]) {
  if (items.length) await supabase.storage.from('assignment-files').remove(items.map((a) => a.path));
}

/**
 * Edits a posted activity, like the mobile app's Edit activity: title, instructions, deadline and
 * files (`kept` stay, `added` are uploaded, the rest are deleted). A later deadline reopens it.
 */
export async function updateAssignment(
  a: { id: string; class_id: string; attachments?: Attachment[] },
  v: { title: string; description: string; due_at: string },
  kept: Attachment[],
  added: File[],
) {
  const uploaded = await uploadAssignmentFiles(a.class_id, a.id, added);
  try {
    must(
      await supabase
        .from('assignments')
        .update({ title: v.title.trim(), description: v.description.trim(), due_at: v.due_at, attachments: [...kept, ...uploaded] })
        .eq('id', a.id)
        .select('id'),
    );
  } catch (e) {
    await removeAssignmentFiles(uploaded);
    throw e;
  }
  const keptPaths = new Set(kept.map((k) => k.path));
  await removeAssignmentFiles((a.attachments ?? []).filter((x) => !keptPaths.has(x.path))).catch(() => {});
}

/** Moves an activity's deadline. Students can turn in until it, so a later deadline reopens a closed activity. */
export async function updateAssignmentDue(id: string, dueAt: string) {
  must(await supabase.from('assignments').update({ due_at: dueAt }).eq('id', id).select('id'));
}

/** A short-lived download link for an attachment (the bucket is private). */
export async function attachmentUrl(a: Attachment) {
  const { data, error } = await supabase.storage.from('assignment-files').createSignedUrl(a.path, 60 * 10, { download: a.name });
  if (error || !data) throw new Error(error?.message ?? 'Could not open the file');
  return data.signedUrl;
}

export const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export async function postAnnouncement(v: { class_id: string; title: string; message: string }) {
  must(await supabase.from('announcements').insert({ ...v, title: v.title.trim(), message: v.message.trim() }).select('id'));
}
export async function deletePost(table: 'assignments' | 'announcements', id: string, attachments: Attachment[] = []) {
  must(await supabase.from(table).delete().eq('id', id).select('id'));
  if (attachments.length) await supabase.storage.from('assignment-files').remove(attachments.map((a) => a.path));
}

/** "a / b / c" → ["a","b","c"] (alternative accepted answers). */
export const alternatives = (s: string) =>
  s
    .split('/')
    .map((x) => x.trim())
    .filter(Boolean);

/* ---------- Class roster (students) ---------- */

export type ClassWithCount = ClassRef & { description: string; students: number };

/** The instructor's classes with how many students each has. */
export async function fetchMyClassesWithCounts(): Promise<ClassWithCount[]> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('Not signed in');
  const rows = must(
    await supabase.from('classes').select('id, code, title, section, description, class_students(count)').eq('instructor_id', auth.user.id).order('code'),
  ) as Raw[];
  return rows.map((r) => ({ ...(r as unknown as ClassRef & { description: string }), students: count(r.class_students) }));
}

/**
 * Adds students by email (the database lower-cases emails and only allows the class's own instructor).
 * Emails already in the class are skipped. Returns how many were added and which were skipped.
 */
export async function addStudents(classId: string, list: { email: string; full_name: string }[]) {
  const existing = new Set((await fetchRoster(classId)).map((s) => s.email.toLowerCase()));
  const seen = new Set<string>();
  const fresh = list
    .map((s) => ({ email: s.email.trim().toLowerCase(), full_name: s.full_name.trim() }))
    .filter((s) => {
      if (existing.has(s.email) || seen.has(s.email)) return false;
      seen.add(s.email);
      return true;
    });
  if (fresh.length) must(await supabase.from('class_students').insert(fresh.map((s) => ({ ...s, class_id: classId }))).select('id'));
  return { added: fresh.length, skipped: list.length - fresh.length };
}

export async function renameStudent(id: string, fullName: string) {
  must(await supabase.from('class_students').update({ full_name: fullName.trim() }).eq('id', id).select('id'));
}

export async function removeStudent(id: string) {
  must(await supabase.from('class_students').delete().eq('id', id).select('id'));
}

/** Basic email check used by the forms. */
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
