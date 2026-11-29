import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TabHero } from '@/components/hero';
import { HistorySection } from '@/components/history-section';
import { ClassTag, classStripe } from '@/components/class-color';
import { Paged } from '@/components/paged';
import { Caption, Card, Empty, H2, Label, Loading, OfflineNote, Row, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { isAvailable, isCompleted, QuizBadge, quizHref } from '@/components/quiz-badge';
import { useMarkSeen } from '@/hooks/use-seen';
import { useStudentHome } from '@/hooks/use-student';
import { quizAvailability } from '@/lib/data';

export default function StudentQuizzes() {
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  const quizzes = data?.quizzes ?? [];
  const available = quizzes.filter(isAvailable);
  const completed = quizzes.filter(isCompleted);
  useMarkSeen('quizzes', data ? quizzes.map((q) => q.id) : undefined);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.primary }} edges={['top']}>
      <Screen onRefresh={refresh}>
        <TabHero role="student" title="Quizzes" subtitle="Keep track of your coursework." />
        <OfflineNote show={offline} savedAt={savedAt} />
        {loading && !data ? <Loading /> : null}
        {data && available.length === 0 ? (
          <Empty icon="create-outline" title="You’re all caught up" body={completed.length ? 'New quizzes from your instructors appear here. Finished ones are in History below.' : 'New quizzes from your instructors appear here.'} />
        ) : null}
        <Paged items={available} noun="quizzes" render={(q) => quizCard(q, false)} />
        <HistorySection count={completed.length} hint="Quizzes and exams you finished or missed">
          <Paged items={completed} noun="quizzes" render={(q) => quizCard(q, true)} />
        </HistorySection>
      </Screen>
    </SafeAreaView>
  );

  function quizCard(q: (typeof quizzes)[number], finished: boolean) {
          const s = quizAvailability(q, q.mine);
          const label = { open: 'Available', retake: 'Try again', in_progress: 'In progress', not_open: 'Coming up', closed: 'Missed', waiting: 'Submitted', done: 'Completed' }[s.state];
          return (
            <Pressable key={q.id} onPress={() => router.push(finished && s.submitted ? `/student/quiz/result/${q.id}` : quizHref(q))} style={({ pressed }) => [pressed && { opacity: 0.85 }]}>
              <Card style={[{ gap: 8 }, classStripe(q.class?.code)]}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Label>{label}</Label>
                  <QuizBadge q={q} />
                </Row>
                <View>
                  <H2>{q.title}</H2>
                  <ClassTag code={q.class?.code} section={q.class?.section} />
                  <Caption style={{ marginTop: 4 }}>
                    {q.questions} questions · {q.time_limit_minutes} minutes
                  </Caption>
                </View>
              </Card>
            </Pressable>
          );
  }
}
