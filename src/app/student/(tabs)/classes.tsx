import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TabHero } from '@/components/hero';
import { ClassCard } from '@/components/class-card';
import { SectionHeader } from '@/components/list-parts';
import { Paged } from '@/components/paged';
import { Caption, Card, Empty, H2, Label, Loading, OfflineNote, Row, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useMarkSeen } from '@/hooks/use-seen';
import { useStudentHome } from '@/hooks/use-student';
import { useAuth } from '@/lib/auth';

export default function StudentClasses() {
  const { email } = useAuth();
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  useMarkSeen('classes', data ? data.classes.map((c) => c.id) : undefined);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.primary }} edges={['top']}>
      <Screen onRefresh={refresh}>
        <TabHero role="student" title="My Classes" subtitle="Your learning, all in one place." />
        <OfflineNote show={offline} savedAt={savedAt} />
        {loading && !data ? <Loading /> : null}
        {data && data.classes.length === 0 ? (
          <Empty icon="book-outline" title="No classes yet" body={`Ask your instructor to add ${email ?? 'your email'} to their class. It will show up here.`} />
        ) : null}
        {data?.classes.length ? <SectionHeader title="Enrolled this semester" /> : null}
        <Paged items={data?.classes ?? []} noun="classes" render={(c) => {
          if (!data) return null;
          const quizzes = data.quizzes.filter((q) => q.class_id === c.id);
          const activities = data.feed.assignments.filter((a) => a.class_id === c.id).length;
          return (
            <ClassCard
              key={c.id}
              code={c.code}
              section={c.section}
              title={c.title}
              stats={[
                { icon: 'create', label: `${quizzes.length} ${quizzes.length === 1 ? 'quiz' : 'quizzes'}` },
                { icon: 'document-attach', label: `${activities} ${activities === 1 ? 'activity' : 'activities'}` },
              ]}
              onPress={() => router.push(`/student/class/${c.id}`)}
            />
          );
        }} />
      </Screen>
    </SafeAreaView>
  );
}
