import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TabHero } from '@/components/hero';
import { CaughtUp, HistoryButton, SectionHeader } from '@/components/list-parts';
import { Paged } from '@/components/paged';
import { isAvailable, isCompleted } from '@/components/quiz-badge';
import { StudentQuizCard } from '@/components/student-quiz-card';
import { Empty, Loading, OfflineNote, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useMarkSeen } from '@/hooks/use-seen';
import { useStudentHome } from '@/hooks/use-student';
import { quizAvailability } from '@/lib/data';

/**
 * Quizzes & exams to take now, then the ones coming up. Finished and missed ones are in History
 * (the clock icon beside the title).
 */
export default function StudentQuizzes() {
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  const quizzes = data?.quizzes ?? [];
  const available = quizzes.filter(isAvailable);
  const now = available.filter((q) => quizAvailability(q, q.mine).state !== 'not_open');
  const upcoming = available.filter((q) => quizAvailability(q, q.mine).state === 'not_open');
  const completed = quizzes.filter(isCompleted);
  useMarkSeen('quizzes', data ? quizzes.map((q) => q.id) : undefined);
  const openHistory = () => router.push('/student/quiz-history');

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.primary }} edges={['top']}>
      <Screen onRefresh={refresh}>
        <TabHero
          role="student"
          title="Quizzes"
          subtitle="Keep track of your coursework."
          right={<HistoryButton onPress={openHistory} count={completed.length} what="finished or missed quizzes" />}
        />
        <OfflineNote show={offline} savedAt={savedAt} />
        {loading && !data ? <Loading /> : null}
        {data && !quizzes.length ? <Empty icon="create-outline" title="No quizzes yet" body="Quizzes and exams from your instructors appear here." /> : null}

        {now.length ? (
          <>
            <SectionHeader title="Take now" count={now.length} />
            <Paged items={now} noun="quizzes" render={(q) => <StudentQuizCard key={q.id} q={q} />} />
          </>
        ) : null}
        {upcoming.length ? (
          <>
            <SectionHeader title="Coming up" count={upcoming.length} />
            <Paged items={upcoming} noun="quizzes" render={(q) => <StudentQuizCard key={q.id} q={q} />} />
          </>
        ) : null}
        {data && quizzes.length > 0 && !available.length ? (
          <CaughtUp
            title="You’re all caught up"
            body={completed.length ? `${completed.length} finished or missed quiz${completed.length === 1 ? '' : 'zes'} in History.` : 'New quizzes from your instructors appear here.'}
            onHistory={completed.length ? openHistory : undefined}
          />
        ) : null}
      </Screen>
    </SafeAreaView>
  );
}
