import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppHeader, Caption, Card, Empty, H2, Label, Loading, OfflineNote, Row, Screen, Segmented } from '@/components/ui';
import { colors } from '@/constants/theme';
import { isAvailable, isCompleted, QuizBadge, quizHref } from '@/components/quiz-badge';
import { useMarkSeen } from '@/hooks/use-seen';
import { useStudentHome } from '@/hooks/use-student';
import { quizAvailability } from '@/lib/data';

export default function StudentQuizzes() {
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  const [tab, setTab] = useState<'available' | 'completed'>('available');
  const quizzes = data?.quizzes ?? [];
  const available = quizzes.filter(isAvailable);
  const completed = quizzes.filter(isCompleted);
  const list = tab === 'available' ? available : completed;
  useMarkSeen('quizzes', data ? quizzes.map((q) => q.id) : undefined);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      <Screen onRefresh={refresh}>
        <AppHeader crumb="Student" title="Quizzes" subtitle="Keep track of your coursework." />
        <OfflineNote show={offline} savedAt={savedAt} />
        <Segmented
          options={[
            { label: `Available (${available.length})`, value: 'available' as const },
            { label: `Completed (${completed.length})`, value: 'completed' as const },
          ]}
          value={tab}
          onChange={setTab}
        />
        {loading && !data ? <Loading /> : null}
        {data && list.length === 0 ? (
          <Empty icon="create-outline" title={tab === 'available' ? 'You’re all caught up' : 'No completed quizzes yet'} body={tab === 'available' ? 'New quizzes from your instructors appear here.' : 'Quizzes you finish show up here with your score.'} />
        ) : null}
        {list.map((q) => {
          const s = quizAvailability(q, q.mine);
          const label = { open: 'Available', retake: 'Try again', in_progress: 'In progress', not_open: 'Coming up', closed: 'Missed', waiting: 'Submitted', done: 'Completed' }[s.state];
          return (
            <Pressable key={q.id} onPress={() => router.push(tab === 'completed' && s.submitted ? `/student/quiz/result/${q.id}` : quizHref(q))} style={({ pressed }) => [pressed && { opacity: 0.85 }]}>
              <Card style={{ gap: 8 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Label>{label}</Label>
                  <QuizBadge q={q} />
                </Row>
                <View>
                  <H2>{q.title}</H2>
                  <Caption>
                    {q.class?.code} · {q.questions} questions · {q.time_limit_minutes} minutes
                  </Caption>
                </View>
              </Card>
            </Pressable>
          );
        })}
      </Screen>
    </SafeAreaView>
  );
}
