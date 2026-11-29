import { Pill } from '@/components/ui';
import { quizAvailability, type QuizSummary } from '@/lib/data';
import { fmtDate, fmtDateTime, pct } from '@/lib/format';

/** Quizzes a student can still start, continue or retake (also ones that open later). */
export const isAvailable = (q: QuizSummary) => ['open', 'retake', 'in_progress', 'not_open'].includes(quizAvailability(q, q.mine).state);
/** Quizzes the student has submitted at least once, or missed. */
export const isCompleted = (q: QuizSummary) => {
  const s = quizAvailability(q, q.mine);
  return s.submitted || s.state === 'closed';
};

/** Where tapping a quiz goes: its result once submitted (and nothing to do now), otherwise its start page. */
export const quizHref = (q: QuizSummary): `/student/quiz/result/${string}` | `/student/quiz/${string}` => {
  const s = quizAvailability(q, q.mine);
  return s.submitted && !['retake', 'in_progress'].includes(s.state) ? `/student/quiz/result/${q.id}` : `/student/quiz/${q.id}`;
};

/** The student's status for a quiz: score (when shown), being checked, in progress, opens / due… */
export function QuizBadge({ q }: { q: QuizSummary }) {
  const s = quizAvailability(q, q.mine);
  const a = q.attempts[0];
  if (s.state === 'in_progress') return <Pill label="In progress" tone="gold" />;
  if (s.state === 'not_open') return <Pill label={`Opens ${fmtDateTime(q.opens_at ?? null)}`} tone="muted" />;
  if (s.state === 'closed') return <Pill label="Missed" tone="red" />;
  if (!s.submitted) return <Pill label={q.due_at ? `Due ${fmtDate(q.due_at)}` : 'Available'} tone="gold" />;
  if (q.mine?.needs_grading) return <Pill label="Being checked" tone="gold" />;
  if (!a) return <Pill label="Submitted · results later" tone="muted" />;
  const p = pct(a.score, a.total);
  const passed = p >= q.passing_score;
  const retake = s.state === 'retake' ? ` · ${s.max - s.used} ${s.max - s.used === 1 ? 'try' : 'tries'} left` : '';
  return <Pill label={`${p}% · ${passed ? 'Passed' : 'Failed'}${retake}`} tone={passed ? 'green' : 'red'} />;
}
