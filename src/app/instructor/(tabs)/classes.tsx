import { router } from 'expo-router';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ClassCard } from '@/components/class-card';
import { SectionHeader } from '@/components/list-parts';
import { Paged } from '@/components/paged';
import { TabHero } from '@/components/hero';
import { Caption, Card, Empty, H2, Loading, OfflineNote, Pill, Row, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useClasses } from '@/hooks/use-classes';
import { Pressable } from 'react-native';

export default function InstructorClasses() {
  const { data, loading, offline, savedAt, refresh, error } = useClasses();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.primary }} edges={['top']}>
      <Screen onRefresh={refresh}>
        <TabHero role="instructor" title="Manage Classes" subtitle="Students, activities & settings" />
        <OfflineNote show={offline} savedAt={savedAt} />
        <Caption>One class per subject you teach. The administrator sets them up from your schedule, with the section’s students already enrolled.</Caption>
        {loading && !data ? <Loading /> : null}
        {error ? <Caption style={{ color: colors.danger }}>{error}</Caption> : null}
        {data && data.length === 0 ? (
          <Empty icon="people-outline" title="No classes yet" body="Your classes appear here once the administrator schedules a subject for you." />
        ) : null}
        {data?.length ? <SectionHeader title="Classes you teach" /> : null}
        <Paged items={data ?? []} noun="classes" render={(c) => (
          <ClassCard
            key={c.id}
            code={c.code}
            section={c.section}
            title={c.title}
            badge={c._pending ? <Pill label="Waiting to upload" tone="gold" /> : null}
            stats={[
              { icon: 'people', label: `${c.students} ${c.students === 1 ? 'student' : 'students'}` },
              { icon: 'create', label: `${c.quizzes} ${c.quizzes === 1 ? 'quiz' : 'quizzes'}` },
              { icon: 'document-attach', label: `${c.assignments} ${c.assignments === 1 ? 'activity' : 'activities'}` },
            ]}
            onPress={() => router.push({ pathname: '/instructor/class/[id]', params: { id: c.id, tab: 'announcements' } })}
          />
        )} />
      </Screen>
    </SafeAreaView>
  );
}
