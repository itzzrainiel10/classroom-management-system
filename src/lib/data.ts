import { randomUUID } from 'expo-crypto';

import type { OutboxOp } from './offline';
import { supabase } from './supabase';

/* ---------- Types ---------- */

export type ClassRef = { code: string; title: string; section: string };
export type ClassRow = ClassRef & { id: string; instructor_id: string; description: string; created_at: string; subject_id?: string | null };
export type ClassSummary = ClassRow & { students: number; quizzes: number; assignments: number; _pending?: true };
export type Student = { id: string; class_id: string; email: string; full_name: string; created_at: string; _pending?: true };
export type QuizStatus = 'draft' | 'published';
export type AssessmentKind = 'quiz' | 'exam';
export type Quiz = {
  kind?: AssessmentKind;
  id: string;
  class_id: string;
  title: string;
  description: string;
  due_at: string | null;
  time_limit_minutes: number;
  passing_score: number;
  status: QuizStatus;
  created_at: string;
  /** Settings (see the quiz_generator migration); missing on rows cached before it. */
  opens_at?: string | null;
  shuffle_questions?: boolean;
  shuffle_choices?: boolean;
  /** Questions each student gets at random (null = all). */
  question_count?: number | null;
  max_attempts?: number;
  /** Score shown right after submitting; otherwise once results_released_at is set. */
  show_results?: boolean;
  results_released_at?: string | null;
  _pending?: true;
};
/** The student's own status for a quiz (from my_quiz_status; no scores). */
export type MyQuizStatus = {
  quiz_id: string;
  attempts_used: number;
  submitted_at: string | null;
  needs_grading: boolean;
  results_visible: boolean;
  in_progress: boolean;
  deadline_at: string | null;
};
export type QuizSummary = Quiz & { class: ClassRef | null; questions: number; enrolled: number; attempts: Attempt[]; mine?: MyQuizStatus | null };
export type QuestionType = 'multiple_choice' | 'true_false' | 'modified_true_false' | 'identification' | 'short_answer' | 'enumeration' | 'essay';
export const QUESTION_TYPES: { type: QuestionType; label: string; short: string }[] = [
  { type: 'multiple_choice', label: 'Multiple choice', short: 'Multiple choice' },
  { type: 'true_false', label: 'True or False', short: 'True / False' },
  { type: 'modified_true_false', label: 'Modified True or False', short: 'Modified T/F' },
  { type: 'identification', label: 'Identification', short: 'Identification' },
  { type: 'short_answer', label: 'Short answer', short: 'Short answer' },
  { type: 'enumeration', label: 'Enumeration', short: 'Enumeration' },
  { type: 'essay', label: 'Essay', short: 'Essay' },
];
/** How identification and short answers are checked (answer.check). */
export type CheckMethod = 'exact' | 'case_sensitive' | 'keywords' | 'manual';
export const CHECK_METHODS: { value: CheckMethod; label: string; hint: string }[] = [
  { value: 'exact', label: 'Exact', hint: 'Must match one accepted answer. Capital letters and extra spaces don’t matter.' },
  { value: 'case_sensitive', label: 'Exact + capitals', hint: 'Must match one accepted answer exactly, including capital letters.' },
  { value: 'keywords', label: 'Keywords', hint: 'Correct when the answer contains every keyword listed (separate them with /).' },
  { value: 'manual', label: 'I’ll check it', hint: 'You give the points yourself under Results, like an essay.' },
];
/** Essays and manually checked answers wait for the instructor's points. */
export const isManual = (type: QuestionType | undefined, answer: { check?: CheckMethod } | undefined) =>
  type === 'essay' || ((type === 'identification' || type === 'short_answer') && answer?.check === 'manual');
export const typeLabel = (t: QuestionType | undefined) => QUESTION_TYPES.find((x) => x.type === (t ?? 'multiple_choice'))?.label ?? 'Multiple choice';
export type Question = {
  id: string;
  quiz_id: string;
  position: number;
  prompt: string;
  choices: string[];
  type?: QuestionType;
  points?: number;
  /** Number of blanks for enumeration. */
  item_count?: number;
};
/** One student answer, in question order. */
export type Response =
  | { choice: number }
  | { value: boolean; correction?: string }
  | { text: string }
  | { items: string[] }
  | Record<string, never>;
export type ItemScore = { question_id: string; points: number; max: number; pending: boolean };
export type Attempt = {
  id: string;
  quiz_id: string;
  student_id: string;
  student_name: string;
  student_email: string;
  answers: number[];
  responses?: Response[];
  item_scores?: ItemScore[];
  /** An essay is waiting for the instructor's points. */
  needs_grading?: boolean;
  graded_at?: string | null;
  feedback?: string;
  score: number;
  total: number;
  started_at: string | null;
  submitted_at: string;
  /** How many attempts the student has used (the row holds the latest). */
  attempts_used?: number;
  history?: { attempt: number; score: number; total: number; started_at: string | null; submitted_at: string }[];
};
/** A file attached to an assignment (private "assignment-files" bucket, path <class>/<assignment>/<file>). */
export type Attachment = { path: string; name: string; size: number; type: string };
export type Assignment = { id: string; class_id: string; title: string; description: string; due_at: string | null; created_at: string; attachments?: Attachment[]; class?: ClassRef | null; _pending?: true };
export type Announcement = { id: string; class_id: string; title: string; message: string; created_at: string; author_name?: string; class?: ClassRef | null; _pending?: true };
export type AnnouncementMessage = {
  id: string;
  announcement_id: string;
  author_id: string;
  author_name: string;
  message: string;
  created_at: string;
  deleted_at?: string | null;
  /** Who reacted with what (one per person). */
  reactions?: { user_id: string; emoji: string }[];
  heart_count?: number;
  hearted_by_me?: boolean;
};
export type AnnouncementMentionOption = { user_id: string; full_name: string };
export type Schedule = { id: string; class_id: string; day_of_week: number; start_time: string; end_time: string; room: string; class?: ClassRef | null; _pending?: true };

/* ---------- Helpers ---------- */

function client() {
  if (!supabase) throw new Error('Not connected to the server');
  return supabase;
}

function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

const count = (v: unknown) => (Array.isArray(v) && v[0] && typeof v[0].count === 'number' ? (v[0].count as number) : 0);

type Raw = Record<string, unknown>;

function toQuizSummary(r: Raw): QuizSummary {
  const cls = r.classes as (ClassRef & { class_students?: unknown }) | null;
  return {
    ...(r as unknown as Quiz),
    class: cls ? { code: cls.code, title: cls.title, section: cls.section } : null,
    questions: count(r.quiz_questions),
    enrolled: count(cls?.class_students),
    attempts: (r.quiz_attempts as Attempt[] | undefined) ?? [],
  };
}

/* ---------- Instructor reads ---------- */

export async function fetchClasses(): Promise<ClassSummary[]> {
  const rows = must(
    await client()
      .from('classes')
      .select('*, class_students(count), quizzes(count), assignments(count)')
      .order('created_at', { ascending: false }),
  ) as Raw[];
  return rows.map((r) => ({
    ...(r as unknown as ClassRow),
    students: count(r.class_students),
    quizzes: count(r.quizzes),
    assignments: count(r.assignments),
  }));
}

export async function fetchClassDetail(id: string) {
  const c = client();
  const [cls, students, quizzes, assignments, announcements, schedules] = await Promise.all([
    c.from('classes').select('*').eq('id', id).maybeSingle(),
    c.from('class_students').select('*').eq('class_id', id).order('full_name'),
    c.from('quizzes').select('*, quiz_questions(count), quiz_attempts(id)').eq('class_id', id).order('created_at', { ascending: false }),
    c.from('assignments').select('*').eq('class_id', id).order('created_at', { ascending: false }),
    c.from('announcements').select('*').eq('class_id', id).order('created_at', { ascending: false }),
    c.from('class_schedules').select('*').eq('class_id', id).order('day_of_week'),
  ]);
  return {
    cls: must(cls) as ClassRow | null,
    students: must(students) as Student[],
    quizzes: (must(quizzes) as Raw[]).map((q) => ({
      ...(q as unknown as Quiz),
      questions: count(q.quiz_questions),
      submitted: Array.isArray(q.quiz_attempts) ? q.quiz_attempts.length : 0,
    })),
    assignments: await withDoneCounts(must(assignments) as Assignment[]),
    announcements: must(announcements) as Announcement[],
    schedules: must(schedules) as Schedule[],
  };
}

/** How many students marked each assignment done (0 when the database doesn't have the table yet). */
async function withDoneCounts(list: Assignment[]): Promise<(Assignment & { done: number })[]> {
  if (!list.length) return [];
  const { data, error } = await client().from('assignment_completions').select('assignment_id').in('assignment_id', list.map((a) => a.id));
  const counts = new Map<string, number>();
  if (!error) for (const r of data as { assignment_id: string }[]) counts.set(r.assignment_id, (counts.get(r.assignment_id) ?? 0) + 1);
  return list.map((a) => ({ ...a, done: counts.get(a.id) ?? 0 }));
}

export async function fetchQuizSummaries(): Promise<QuizSummary[]> {
  const rows = must(
    await client()
      .from('quizzes')
      .select('*, classes(code, title, section, class_students(count)), quiz_questions(count), quiz_attempts(*)')
      .order('created_at', { ascending: false }),
  ) as Raw[];
  return rows.map(toQuizSummary);
}

export async function fetchQuizResults(quizId: string) {
  const c = client();
  const quiz = must(
    await c.from('quizzes').select('*, classes(code, title, section, class_students(count)), quiz_questions(count), quiz_attempts(*)').eq('id', quizId).maybeSingle(),
  ) as Raw | null;
  if (!quiz) return null;
  const roster = must(await c.from('class_students').select('*').eq('class_id', quiz.class_id as string).order('full_name')) as Student[];
  return { quiz: toQuizSummary(quiz), roster };
}

export async function fetchQuizForEdit(quizId: string) {
  const c = client();
  const [quiz, questions, keys, attempts] = await Promise.all([
    c.from('quizzes').select('*').eq('id', quizId).maybeSingle(),
    c.from('quiz_questions').select('*').eq('quiz_id', quizId).order('position'),
    c.from('quiz_answer_keys').select('question_id, correct_index, answer').eq('quiz_id', quizId),
    c.from('quiz_attempts').select('id', { count: 'exact', head: true }).eq('quiz_id', quizId),
  ]);
  const keyMap = new Map((must(keys) as { question_id: string; correct_index: number | null; answer: AnswerKey }[]).map((k) => [k.question_id, k]));
  return {
    quiz: must(quiz) as Quiz | null,
    questions: (must(questions) as Question[]).map((q) => ({ ...q, correct_index: keyMap.get(q.id)?.correct_index ?? 0, answer: keyMap.get(q.id)?.answer ?? {} })),
    /** Students have answered: the questions are locked (settings can still change). */
    answered: (attempts.count ?? 0) > 0,
  };
}

export async function fetchSchedules(): Promise<Schedule[]> {
  const rows = must(await client().from('class_schedules').select('*, classes(code, title, section)').order('day_of_week').order('start_time')) as Raw[];
  return rows.map((r) => ({ ...(r as unknown as Schedule), class: (r.classes as ClassRef | null) ?? null }));
}

export async function fetchFeed() {
  const c = client();
  const [assignments, announcements] = await Promise.all([
    c.from('assignments').select('*, classes(code, title, section)').order('created_at', { ascending: false }).limit(50),
    c.from('announcements').select('*, classes(code, title, section)').order('created_at', { ascending: false }).limit(50),
  ]);
  return {
    assignments: (must(assignments) as Raw[]).map((r) => ({ ...(r as unknown as Assignment), class: (r.classes as ClassRef | null) ?? null })),
    announcements: (must(announcements) as Raw[]).map((r) => ({ ...(r as unknown as Announcement), class: (r.classes as ClassRef | null) ?? null })),
  };
}

export async function fetchAnnouncementMessages(announcementId: string): Promise<AnnouncementMessage[]> {
  const c = client();
  const rows = must(
    await c
      .from('announcement_messages')
      .select('id, announcement_id, author_id, author_name, message, created_at, deleted_at')
      .eq('announcement_id', announcementId)
      .order('created_at', { ascending: false })
      .limit(100),
  ) as AnnouncementMessage[];
  if (!rows.length) return rows;

  const [authResult, reactionsResult] = await Promise.all([
    c.auth.getUser(),
    c.from('announcement_message_reactions').select('message_id, user_id, emoji').eq('announcement_id', announcementId),
  ]);
  if (authResult.error) throw new Error(authResult.error.message);
  const reactions = must(reactionsResult) as { message_id: string; user_id: string; emoji?: string }[];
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

/* ---------- Activity questions (same chat as announcements, on an activity) ---------- */

/** Which class discussion: under an announcement, or the questions on an activity (assignment). */
export type ThreadKind = 'announcement' | 'activity';
const THREADS = {
  announcement: { table: 'announcement_messages', fk: 'announcement_id', reactions: 'announcement_message_reactions', react: 'react_announcement_message', remove: 'delete_announcement_message' },
  activity: { table: 'assignment_messages', fk: 'assignment_id', reactions: 'assignment_message_reactions', react: 'react_assignment_message', remove: 'delete_assignment_message' },
} as const;
export const threadInfo = (kind: ThreadKind) => THREADS[kind];

export async function fetchThreadMessages(kind: ThreadKind, id: string): Promise<AnnouncementMessage[]> {
  if (kind === 'announcement') return fetchAnnouncementMessages(id);
  const t = THREADS[kind];
  const c = client();
  const [rows, rx] = await Promise.all([
    c.from(t.table).select(`id, ${t.fk}, author_id, author_name, message, created_at, deleted_at`).eq(t.fk, id).order('created_at', { ascending: false }).limit(100),
    c.from(t.reactions).select('message_id, user_id, emoji').eq(t.fk, id),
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
    await client().from('assignment_messages').insert({ assignment_id: id, message: message.trim() }).select('id, assignment_id, author_id, author_name, message, created_at').single(),
  ) as unknown as AnnouncementMessage & { assignment_id: string };
  return { ...row, announcement_id: row.assignment_id };
}

/** Names of the people who reacted in a class chat (user id → name). Empty if it can't be loaded. */
export async function fetchReactorNames(kind: ThreadKind, id: string): Promise<Record<string, string>> {
  try {
    const rows = must(await client().rpc('thread_reactor_names', { _kind: kind, _thread: id })) as { user_id: string; full_name: string }[];
    return Object.fromEntries((rows ?? []).map((r) => [r.user_id, r.full_name]));
  } catch {
    return {};
  }
}

export async function reactThreadMessage(kind: ThreadKind, messageId: string, emoji: string | null) {
  must(await client().rpc(THREADS[kind].react, { _message: messageId, _emoji: emoji }));
}

export async function deleteThreadMessage(kind: ThreadKind, messageId: string) {
  must(await client().rpc(THREADS[kind].remove, { _message: messageId }));
}

export async function fetchAnnouncementMentionOptions(announcementId: string): Promise<AnnouncementMentionOption[]> {
  return must(await client().rpc('announcement_mention_options', { _announcement_id: announcementId })) as AnnouncementMentionOption[];
}

export async function sendAnnouncementMessage(announcementId: string, message: string, mentionedUserIds: string[] = []): Promise<AnnouncementMessage> {
  return must(
    await client()
      .from('announcement_messages')
      .insert({ announcement_id: announcementId, message: message.trim(), mentioned_user_ids: mentionedUserIds })
      .select('id, announcement_id, author_id, author_name, message, created_at')
      .single(),
  ) as AnnouncementMessage;
}

/** Messenger-style reaction on a class message (the same emoji again, or null, removes it). */
export async function reactAnnouncementMessage(messageId: string, emoji: string | null) {
  must(await client().rpc('react_announcement_message', { _message: messageId, _emoji: emoji }));
}

/** Deletes a class message for everyone (its author, or the class instructor). */
export async function deleteAnnouncementMessage(messageId: string) {
  must(await client().rpc('delete_announcement_message', { _message: messageId }));
}

export async function toggleAnnouncementMessageHeart(announcementId: string, messageId: string, heartedByMe: boolean) {
  const c = client();
  const { data, error } = await c.auth.getUser();
  if (error) throw new Error(error.message);
  if (!data.user) throw new Error('Sign in to react to messages.');

  const query = c.from('announcement_message_reactions');
  if (heartedByMe) {
    must(await query.delete().eq('announcement_id', announcementId).eq('message_id', messageId).eq('user_id', data.user.id).select('message_id'));
    return;
  }
  must(await query.upsert(
    { announcement_id: announcementId, message_id: messageId, user_id: data.user.id },
    { onConflict: 'message_id,user_id', ignoreDuplicates: true },
  ).select('message_id'));
}

/* ---------- Student reads ---------- */

/** The student's own status for each quiz they can see (submitted, attempts used, in progress — never scores). */
export async function fetchMyQuizStatus(): Promise<MyQuizStatus[]> {
  return must(await client().rpc('my_quiz_status')) as MyQuizStatus[];
}

export async function fetchQuizToTake(quizId: string) {
  const c = client();
  const [quiz, questions, attempt, status] = await Promise.all([
    c.from('quizzes').select('*, classes(code, title, section), quiz_questions(count)').eq('id', quizId).maybeSingle(),
    c.from('quiz_questions').select('*').eq('quiz_id', quizId).order('position'),
    // Only returned once the instructor shows results (row-level security).
    c.from('quiz_attempts').select('*').eq('quiz_id', quizId).maybeSingle(),
    c.rpc('my_quiz_status'),
  ]);
  const q = must(quiz) as Raw | null;
  const mine = ((must(status) as MyQuizStatus[] | null) ?? []).find((s) => s.quiz_id === quizId) ?? null;
  return {
    quiz: q ? { ...toQuizSummary(q), mine } : null,
    questions: must(questions) as Question[],
    attempt: must(attempt) as Attempt | null,
    mine,
  };
}

/** What a student may do with a quiz right now. */
export function quizAvailability(quiz: Quiz, mine: MyQuizStatus | null | undefined, now = Date.now()) {
  const used = mine?.attempts_used ?? 0;
  const max = quiz.max_attempts ?? 1;
  const opensAt = quiz.opens_at ? new Date(quiz.opens_at).getTime() : null;
  const dueAt = quiz.due_at ? new Date(quiz.due_at).getTime() : null;
  const submitted = used > 0;
  if (mine?.in_progress) return { state: 'in_progress' as const, submitted, used, max };
  if (opensAt != null && now < opensAt) return { state: 'not_open' as const, submitted, used, max };
  if (submitted && used >= max) return { state: 'done' as const, submitted, used, max };
  if (submitted && mine?.needs_grading) return { state: 'waiting' as const, submitted, used, max };
  if (dueAt != null && now >= dueAt) return { state: submitted ? ('done' as const) : ('closed' as const), submitted, used, max };
  return { state: submitted ? ('retake' as const) : ('open' as const), submitted, used, max };
}

/** A started (or resumed) attempt, from start_quiz. */
export type StartedQuiz = {
  attempt_key: string;
  attempt_no: number;
  question_ids: string[];
  /** Display order of the choices per multiple-choice question (original indexes). */
  choice_orders: Record<string, number[]>;
  responses: Record<string, Response>;
  started_at: string;
  deadline_at: string;
  server_now: string;
};

/** Starts or resumes the attempt on the server; null when offline (the caller then starts locally). */
export async function startQuiz(quizId: string): Promise<StartedQuiz | null> {
  const { data, error } = await client().rpc('start_quiz', { _quiz_id: quizId });
  if (error) {
    if (error.code) throw new Error(error.message);
    return null;
  }
  return data as StartedQuiz;
}

/** Saves the answers so far ({ question id: response }). Silent when offline. */
export async function saveQuizProgress(quizId: string, attemptKey: string, responses: Record<string, Response>) {
  const { error } = await client().rpc('save_quiz_progress', { _quiz_id: quizId, _attempt_key: attemptKey, _responses: responses });
  if (error?.code) throw new Error(error.message);
  return !error;
}

export type Submitted = { attempt: Attempt | null; results_visible: boolean; already: boolean };

/** Submits right away when online; returns null when offline so the caller queues it. */
export async function submitAttemptNow(quizId: string, attemptKey: string, responses: Record<string, Response>, startedAt: string): Promise<Submitted | null> {
  const { data, error } = await client().rpc('submit_quiz_v3', { _quiz_id: quizId, _attempt_key: attemptKey, _responses: responses, _started_at: startedAt });
  if (error) {
    if (error.code) throw new Error(error.message);
    return null;
  }
  return data as Submitted;
}

export const submitAttemptOp = (quizId: string, attemptKey: string, responses: Record<string, Response>, startedAt: string, title: string): Op => ({
  op: { kind: 'rpc', fn: 'submit_quiz_v3', args: { _quiz_id: quizId, _attempt_key: attemptKey, _responses: responses, _started_at: startedAt } },
  label: `Quiz answers “${title}”`,
});

/* ---------- Writes (queued in the outbox, so they work offline) ---------- */

type Op = { op: OutboxOp; label: string };

export function newClassOp(instructorId: string, v: { code: string; title: string; section: string; description: string }): Op & { id: string } {
  const id = randomUUID();
  const row = { id, instructor_id: instructorId, code: v.code.trim(), title: v.title.trim(), section: v.section.trim(), description: v.description.trim(), created_at: new Date().toISOString() };
  return { id, op: { kind: 'insert', table: 'classes', row }, label: `Class ${row.code}` };
}

export function addStudentOp(classId: string, email: string, fullName: string): Op {
  const row = { id: randomUUID(), class_id: classId, email: email.trim().toLowerCase(), full_name: fullName.trim(), created_at: new Date().toISOString() };
  return { op: { kind: 'insert', table: 'class_students', row }, label: `Add ${row.email}` };
}

export const removeStudentOp = (id: string, email: string): Op => ({ op: { kind: 'delete', table: 'class_students', id }, label: `Remove ${email}` });

/** A student's "done" mark on an assignment (assignment_completions; only their own are returned). */
export type Completion = { id: string; assignment_id: string; done_at: string; _pending?: true };

export async function fetchMyCompletions(): Promise<Completion[]> {
  const { data: auth } = await client().auth.getUser();
  if (!auth.user) return [];
  const { data, error } = await client().from('assignment_completions').select('id, assignment_id, done_at').eq('student_id', auth.user.id);
  // Before the database has the table, the dashboard still works (nothing is marked done).
  if (error) return [];
  return data as Completion[];
}

export function markDoneOp(assignmentId: string, title: string): Op {
  const row = { id: randomUUID(), assignment_id: assignmentId, done_at: new Date().toISOString() };
  return { op: { kind: 'insert', table: 'assignment_completions', row }, label: `Done: “${title}”` };
}

export const undoDoneOp = (completionId: string, title: string): Op => ({
  op: { kind: 'delete', table: 'assignment_completions', id: completionId },
  label: `Not done: “${title}”`,
});

/** A posted assignment, for editing (row-level security: only the class instructor can change it). */
export async function fetchAssignment(id: string): Promise<Assignment | null> {
  return must(await client().from('assignments').select('*').eq('id', id).maybeSingle()) as Assignment | null;
}

/** Saves changes to a posted assignment (queued offline like other changes). */
export const updateAssignmentOp = (id: string, v: { title: string; description: string; due_at: string | null; attachments: Attachment[] }): Op => ({
  op: { kind: 'update', table: 'assignments', id, patch: { title: v.title.trim(), description: v.description.trim(), due_at: v.due_at, attachments: v.attachments } },
  label: `Edit activity “${v.title.trim()}”`,
});

/** Removes attachment files that were taken off an assignment (best effort; needs internet). */
export async function removeAssignmentFiles(items: Attachment[]) {
  if (!items.length) return;
  await client().storage.from('assignment-files').remove(items.map((a) => a.path));
}

export function assignmentOp(classId: string, v: { title: string; description: string; due_at: string | null }, extra: { id?: string; attachments?: Attachment[] } = {}): Op {
  const row = {
    id: extra.id ?? randomUUID(),
    class_id: classId,
    title: v.title.trim(),
    description: v.description.trim(),
    due_at: v.due_at,
    attachments: extra.attachments ?? [],
    created_at: new Date().toISOString(),
  };
  return { op: { kind: 'insert', table: 'assignments', row }, label: `Activity “${row.title}”` };
}

export function announcementOp(classId: string, v: { title: string; message: string }): Op {
  const row = { id: randomUUID(), class_id: classId, title: v.title.trim(), message: v.message.trim(), created_at: new Date().toISOString() };
  return { op: { kind: 'insert', table: 'announcements', row }, label: `Announcement “${row.title}”` };
}

export function scheduleOp(classId: string, v: { day_of_week: number; start_time: string; end_time: string; room: string }): Op {
  const row = { id: randomUUID(), class_id: classId, ...v, room: v.room.trim(), created_at: new Date().toISOString() };
  return { op: { kind: 'insert', table: 'class_schedules', row }, label: 'Class schedule' };
}

export const deleteOp = (table: string, id: string, label: string): Op => ({ op: { kind: 'delete', table, id }, label });

/** Answer key for every non-multiple-choice type (see the save_quiz SQL function). */
export type AnswerKey = { value?: boolean; accepted?: string[]; items?: string[][]; guide?: string; check?: CheckMethod };
export type DraftQuestion = { type: QuestionType; prompt: string; choices: string[]; points: number; correct_index: number; answer: AnswerKey };

export type QuizDraft = {
  kind: AssessmentKind;
  id: string;
  class_id: string;
  title: string;
  description: string;
  due_at: string | null;
  time_limit_minutes: number;
  passing_score: number;
  status: QuizStatus;
  questions: DraftQuestion[];
  /** Settings; left out = the saved value is kept (see save_quiz). */
  opens_at?: string | null;
  shuffle_questions?: boolean;
  shuffle_choices?: boolean;
  question_count?: number | null;
  max_attempts?: number;
  show_results?: boolean;
};

/* ---------- Importing questions (quiz-import function, same as the website) ---------- */

/** A question read from a file or pasted text, for the instructor to review before saving. */
export type ImportedQuestion = Omit<DraftQuestion, 'correct_index'> & { correct_index: number | null; source: string; warnings: string[] };
export type ImportResult = { questions: ImportedQuestion[]; warnings: string[]; duplicates: string[]; sources: { name: string; questions: number }[] };
export type ImportFile = { uri: string; name: string; size?: number | null; mimeType?: string | null };
export const IMPORT_MAX_MB = 10;

/** Why a picked file can't be imported, or null. */
export function importFileProblem(f: ImportFile): string | null {
  const ext = (f.name.split('.').pop() ?? '').toLowerCase();
  if (ext === 'doc' || ext === 'xls') return `“${f.name}” uses an old format. Save it as .${ext}x first.`;
  if (!['pdf', 'docx', 'xlsx', 'csv'].includes(ext)) return `“${f.name}” isn’t supported. Use a PDF, Word (.docx), Excel (.xlsx) or CSV file.`;
  if (f.size != null && f.size > IMPORT_MAX_MB * 1048576) return `“${f.name}” is larger than ${IMPORT_MAX_MB} MB.`;
  return null;
}

/**
 * Reads questions from pasted text and/or a file (needs internet). The file goes to the private
 * "quiz-imports" bucket (only its owner can read it); the server extracts the questions. Nothing is
 * saved to a quiz: the questions come back for review. `existing` prompts are skipped as duplicates.
 */
export async function importQuestions(input: { text?: string; file?: ImportFile | null; existing?: string[] }): Promise<ImportResult> {
  const c = client();
  let file: { path: string; name: string } | null = null;
  if (input.file) {
    const problem = importFileProblem(input.file);
    if (problem) throw new Error(problem);
    const { data: auth } = await c.auth.getUser();
    if (!auth.user) throw new Error('Your sign-in has expired. Sign in again.');
    const ext = (input.file.name.split('.').pop() ?? '').toLowerCase();
    const path = `${auth.user.id}/${randomUUID()}.${ext}`;
    const body = await (await fetch(input.file.uri)).arrayBuffer();
    if (body.byteLength > IMPORT_MAX_MB * 1048576) throw new Error(`“${input.file.name}” is larger than ${IMPORT_MAX_MB} MB.`);
    const type = ext === 'csv' ? 'text/csv' : input.file.mimeType || 'application/octet-stream';
    const up = await c.storage.from('quiz-imports').upload(path, body, { contentType: type, upsert: false });
    if (up.error) throw new Error(`Could not upload “${input.file.name}”: ${up.error.message}`);
    file = { path, name: input.file.name };
  }
  const { data, error } = await c.functions.invoke('quiz-import', { body: { text: input.text ?? '', file, existing: input.existing ?? [] } });
  if (error) {
    let message = error.message;
    const ctx = (error as { context?: globalThis.Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const b = (await ctx.json()) as { error?: string };
        if (b?.error) message = b.error;
      } catch {
        /* keep the generic message */
      }
    }
    if (/Failed to send a request|Network request failed/i.test(message)) message = 'Importing needs an internet connection.';
    throw new Error(message);
  }
  return data as ImportResult;
}

/** Shows (or hides again) the results of a quiz whose results are not shown right away. */
export async function setResultsReleased(quizId: string, released: boolean) {
  must(await client().rpc('set_quiz_results_released', { _quiz_id: quizId, _released: released }));
}

export function saveQuizOp(d: QuizDraft): Op {
  const { questions, ...quiz } = d;
  return {
    op: {
      kind: 'rpc',
      fn: 'save_quiz',
      args: { _payload: d },
      table: 'quizzes',
      preview: { ...quiz, created_at: new Date().toISOString() },
    },
    label: `Quiz “${d.title}” (${questions.length} questions)`,
  };
}

/** Submits right away when online so the student sees the score; otherwise returns null and the caller queues it. */
export async function submitQuizNow(quizId: string, responses: Response[], startedAt: string): Promise<Attempt | null> {
  const { data, error } = await client().rpc('submit_quiz_v2', { _quiz_id: quizId, _responses: responses, _started_at: startedAt });
  if (error) {
    if (error.code) throw new Error(error.message);
    return null;
  }
  return data as Attempt;
}

export const submitQuizOp = (quizId: string, responses: Response[], startedAt: string, title: string): Op => ({
  op: { kind: 'rpc', fn: 'submit_quiz_v2', args: { _quiz_id: quizId, _responses: responses, _started_at: startedAt } },
  label: `Quiz answers “${title}”`,
});

/* ---------- Official schedule (set by administrators in the web portal) ---------- */

export type OfficialClass = {
  id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  semester: string;
  academic_year: string;
  subject_code: string;
  subject_name: string;
  section_name: string;
  year_level: number;
  room: string;
  instructor_name: string;
  instructor_employee_id: string;
  updated_at: string;
};
export type Term = { current_semester: string; current_academic_year: string; semester_start: string | null; semester_end: string | null };
export type MyTimetable = { term: Term | null; section: { name: string; year_level: number } | null; classes: OfficialClass[] };

/** The signed-in user's official classes this term (instructor: own classes; student: own section). Read-only. */
export async function fetchMyTimetable(): Promise<MyTimetable> {
  const c = client();
  const { data: auth } = await c.auth.getUser();
  const [classes, term, me] = await Promise.all([
    c.rpc('my_schedule'),
    c.from('app_settings').select('current_semester, current_academic_year, semester_start, semester_end').maybeSingle(),
    auth.user ? c.from('profiles').select('sections(name, year_level)').eq('id', auth.user.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  const sec = (me.data as { sections?: { name: string; year_level: number } | null } | null)?.sections ?? null;
  return { classes: must(classes) as OfficialClass[], term: must(term) as Term | null, section: sec };
}

/* ---------- Instructor application ---------- */

export type ApplicationRow = {
  employee_id: string;
  department: string;
  contact_number: string;
  proof_path: string | null;
  status: 'pending' | 'approved' | 'rejected';
  rejection_reason: string;
  submitted_at: string;
  reviewed_at: string | null;
};

export async function fetchMyApplication(): Promise<ApplicationRow | null> {
  const c = client();
  const { data: auth } = await c.auth.getUser();
  if (!auth.user) return null;
  return must(await c.from('instructor_profiles').select('employee_id, department, contact_number, proof_path, status, rejection_reason, submitted_at, reviewed_at').eq('user_id', auth.user.id).maybeSingle()) as ApplicationRow | null;
}

/** Uploads a proof document (PDF or image) to the private instructor-proofs bucket; returns its path. */
export async function uploadProof(file: { uri: string; name: string; mimeType?: string | null }): Promise<string> {
  const c = client();
  const { data: auth } = await c.auth.getUser();
  if (!auth.user) throw new Error('Not signed in');
  const safe = file.name.replace(/[^\w.-]+/g, '_').slice(-80) || 'proof';
  const path = `${auth.user.id}/${Date.now()}-${safe}`;
  const body = await (await fetch(file.uri)).arrayBuffer();
  const { error } = await c.storage.from('instructor-proofs').upload(path, body, { contentType: file.mimeType ?? 'application/octet-stream', upsert: false });
  if (error) throw new Error(error.message);
  return path;
}

export async function submitApplication(v: { full_name: string; employee_id: string; department: string; contact_number: string; proof_path: string | null }) {
  must(
    await client().rpc('submit_instructor_application', {
      _full_name: v.full_name,
      _employee_id: v.employee_id,
      _department: v.department,
      _contact_number: v.contact_number,
      _proof_path: v.proof_path,
    }),
  );
}

/* ---------- Notifications ---------- */

/** `class_id` / `ref_id` say what the notice is about (e.g. the announcement of a class message); older notices have neither. */
export type Notice = { id: string; kind: string; title: string; body: string; read_at: string | null; created_at: string; class_id?: string | null; ref_id?: string | null };

export async function fetchNotifications(): Promise<Notice[]> {
  return must(await client().from('notifications').select('*').order('created_at', { ascending: false }).limit(60)) as Notice[];
}

export async function markAllRead() {
  must(await client().from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null).select('id'));
}

/* ---------- Grading (essays) ---------- */

export type GradingQuestion = Question & { correct_index: number | null; answer: AnswerKey };

/** One student's answers with the questions and answer key, for the instructor. */
export async function fetchAttemptForGrading(attemptId: string) {
  const c = client();
  const attempt = must(await c.from('quiz_attempts').select('*').eq('id', attemptId).maybeSingle()) as Attempt | null;
  if (!attempt) return null;
  const [quiz, questions, keys] = await Promise.all([
    c.from('quizzes').select('id, title, kind, passing_score').eq('id', attempt.quiz_id).maybeSingle(),
    c.from('quiz_questions').select('*').eq('quiz_id', attempt.quiz_id).order('position'),
    c.from('quiz_answer_keys').select('question_id, correct_index, answer').eq('quiz_id', attempt.quiz_id),
  ]);
  const k = new Map((must(keys) as { question_id: string; correct_index: number | null; answer: AnswerKey }[]).map((x) => [x.question_id, x]));
  return {
    attempt,
    quiz: must(quiz) as { id: string; title: string; kind: AssessmentKind; passing_score: number } | null,
    questions: (must(questions) as Question[]).map((q) => ({ ...q, correct_index: k.get(q.id)?.correct_index ?? null, answer: k.get(q.id)?.answer ?? {} })) as GradingQuestion[],
  };
}

/** Saves essay points ({questionId: points}) and feedback; the server recomputes the total. */
export async function gradeAttempt(attemptId: string, scores: Record<string, number>, feedback: string) {
  return must(await client().rpc('grade_attempt', { _attempt_id: attemptId, _scores: scores, _feedback: feedback })) as Attempt;
}

/* ---------- Sections (students choose theirs once) ---------- */

export type SectionOption = { id: string; name: string; year_level: number; program: string };

/** All sections; readable before sign-in so the sign-up form can list them. */
export async function fetchSections(): Promise<SectionOption[]> {
  return must(await client().from('sections').select('id, name, year_level, program').order('year_level').order('name')) as SectionOption[];
}

/** One-time choice for a student without a section (afterwards only an admin can change it). */
export async function chooseMySection(sectionId: string) {
  must(await client().rpc('choose_my_section', { _section_id: sectionId }));
}

/* ---------- Attendance (Present / Absent) ---------- */

export type AttendanceStatus = 'present' | 'absent';
export type AttendanceSession = { id: string; class_id: string; session_date: string };
export type AttendanceRecord = { id: string; session_id: string; class_id: string; student_email: string; student_name: string; status: AttendanceStatus };

/** One class's attendance (instructor: the whole class; row-level security limits students to their own rows). */
export async function fetchClassAttendance(classId: string) {
  const c = client();
  const [sessions, records] = await Promise.all([
    c.from('attendance_sessions').select('id, class_id, session_date').eq('class_id', classId).order('session_date', { ascending: false }),
    c.from('attendance_records').select('id, session_id, class_id, student_email, student_name, status').eq('class_id', classId),
  ]);
  return { sessions: must(sessions) as AttendanceSession[], records: must(records) as AttendanceRecord[] };
}

/** Save (or replace) attendance for one class and date. Works offline: queued and uploaded later. */
export function attendanceOp(classId: string, date: string, marks: { email: string; status: AttendanceStatus }[], label: string): Op {
  return {
    op: { kind: 'rpc', fn: 'save_attendance', args: { _class_id: classId, _date: date, _records: marks } },
    label: `Attendance · ${label}`,
  };
}

export type MyAttendanceRow = { status: AttendanceStatus; session_date: string; class: ClassRef & { id: string } };

/** The signed-in student's own attendance across their classes. */
export async function fetchMyAttendance(): Promise<MyAttendanceRow[]> {
  const rows = must(
    await client().from('attendance_records').select('status, attendance_sessions(session_date), classes(id, code, title, section)'),
  ) as Raw[];
  return rows
    .map((r) => ({
      status: r.status as AttendanceStatus,
      session_date: ((r.attendance_sessions as { session_date: string } | null)?.session_date ?? '') as string,
      class: r.classes as ClassRef & { id: string },
    }))
    .filter((r) => r.class && r.session_date)
    .sort((a, b) => b.session_date.localeCompare(a.session_date));
}

/* ---------- Assignment attachments ---------- */

export const MAX_ATTACHMENT_MB = 25;

/** Uploads picked files for a new assignment (needs internet). Returns what to store on the assignment. */
export async function uploadAssignmentFiles(classId: string, assignmentId: string, files: { uri: string; name: string; size?: number | null; mimeType?: string | null }[]): Promise<Attachment[]> {
  const c = client();
  const out: Attachment[] = [];
  try {
    for (const f of files) {
      const safe = f.name.replace(/[^\w.-]+/g, '_').slice(-80) || 'file';
      const p = `${classId}/${assignmentId}/${Date.now()}-${safe}`;
      const body = await (await fetch(f.uri)).arrayBuffer();
      const { error } = await c.storage.from('assignment-files').upload(p, body, { contentType: f.mimeType ?? 'application/octet-stream', upsert: false });
      if (error) throw new Error(`“${f.name}” didn’t upload: ${error.message}`);
      out.push({ path: p, name: f.name, size: f.size ?? body.byteLength, type: f.mimeType ?? '' });
    }
  } catch (e) {
    if (out.length) await c.storage.from('assignment-files').remove(out.map((a) => a.path));
    throw e;
  }
  return out;
}

/** Short-lived download link (the bucket is private; enrolled students and the instructor may read). */
export async function attachmentUrl(a: Attachment) {
  const { data, error } = await client().storage.from('assignment-files').createSignedUrl(a.path, 60 * 10);
  if (error || !data) throw new Error(error?.message ?? 'Could not open the file');
  return data.signedUrl;
}

export const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
