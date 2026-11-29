import { useRemote } from '@/hooks/use-remote';
import { fetchClasses, fetchFeed, fetchMyCompletions, fetchMyQuizStatus, fetchQuizSummaries, fetchSchedules, type Completion } from '@/lib/data';
import { pendingDeletes, pendingRows } from '@/lib/offline';
import { fetchMySubmissions } from '@/lib/submissions';

async function fetchStudentHome() {
  const [classes, quizzes, feed, schedules, status, completions, submissions] = await Promise.all([
    fetchClasses(),
    fetchQuizSummaries(),
    fetchFeed(),
    fetchSchedules(),
    fetchMyQuizStatus(),
    fetchMyCompletions(),
    fetchMySubmissions(),
  ]);
  // Scores are only readable once results are shown, so "done / in progress" comes from the student's own status.
  const byQuiz = new Map(status.map((s) => [s.quiz_id, s]));
  return { classes, quizzes: quizzes.map((q) => ({ ...q, mine: byQuiz.get(q.id) ?? null })), feed, schedules, completions, submissions };
}

export type StudentHome = Awaited<ReturnType<typeof fetchStudentHome>>;

/** "Done" marks made offline count right away, before they are uploaded. */
async function withPendingCompletions(d: StudentHome): Promise<StudentHome> {
  const [added, removed] = await Promise.all([pendingRows<Completion>('assignment_completions'), pendingDeletes('assignment_completions')]);
  const all = [...(d.completions ?? []), ...added.filter((a) => !(d.completions ?? []).some((c) => c.id === a.id))];
  return { ...d, completions: all.filter((c) => !removed.has(c.id)) };
}

/** Everything the student side shows, cached together for offline use. */
export function useStudentHome() {
  return useRemote('student-home', fetchStudentHome, withPendingCompletions);
}

/** My turned-in work for an assignment, if any. */
export const mySubmission = (d: StudentHome | undefined, assignmentId: string) => (d?.submissions ?? []).find((s) => s.assignment_id === assignmentId) ?? null;

/** The student's "done" mark for an assignment, if any. */
export const doneMark = (d: StudentHome | undefined, assignmentId: string) => (d?.completions ?? []).find((c) => c.assignment_id === assignmentId) ?? null;
