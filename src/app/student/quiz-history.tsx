import { Paged } from '@/components/paged';
import { isCompleted } from '@/components/quiz-badge';
import { StudentQuizCard } from '@/components/student-quiz-card';
import { Caption, Empty, Loading, OfflineNote, Screen } from '@/components/ui';
import { useStudentHome } from '@/hooks/use-student';

/** Quiz history: quizzes and exams you finished or missed, newest first. Tap one for its results. */
export default function QuizHistory() {
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  const done = (data?.quizzes ?? []).filter(isCompleted).sort((a, b) => (b.due_at ?? b.created_at ?? '').localeCompare(a.due_at ?? a.created_at ?? ''));
  return (
    <Screen onRefresh={refresh}>
      <Caption>Quizzes and exams you finished or missed. Tap one to see your results.</Caption>
      <OfflineNote show={offline} savedAt={savedAt} />
      {loading && !data ? <Loading /> : null}
      {data && !done.length ? <Empty icon="time-outline" title="No history yet" body="Quizzes you finish or miss appear here." /> : null}
      <Paged items={done} noun="quizzes" render={(q) => <StudentQuizCard key={q.id} q={q} finished />} />
    </Screen>
  );
}
