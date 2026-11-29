import { useLocalSearchParams } from 'expo-router';

import { AnnouncementCard } from '@/components/announcement-card';
import { Caption, Empty, Loading, OfflineNote, Screen } from '@/components/ui';
import { useMarkSeen } from '@/hooks/use-seen';
import { useStudentHome } from '@/hooks/use-student';

export default function StudentAnnouncements() {
  // Opened from a message notification: show that announcement first with its messages open.
  const { announcementId } = useLocalSearchParams<{ announcementId?: string }>();
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  const all = data?.feed.announcements ?? [];
  const target = announcementId ? all.find((a) => a.id === announcementId) : undefined;
  const list = target ? [target, ...all.filter((a) => a.id !== target.id)] : all;
  useMarkSeen('announcements', data ? all.map((a) => a.id) : undefined);
  return (
    <Screen onRefresh={refresh}>
      <Caption>The latest from your instructor.</Caption>
      <OfflineNote show={offline} savedAt={savedAt} />
      {loading && !data ? <Loading /> : null}
      {data && !list.length ? <Empty icon="megaphone-outline" title="No announcements" body="Updates from your classes appear here." /> : null}
      {list.map((a) => (
        <AnnouncementCard
          key={a.id}
          a={a}
          classLabel={a.class ? [a.class.code, a.class.section].filter(Boolean).join(' · ') : undefined}
          discussionInitiallyOpen={a.id === announcementId}
        />
      ))}
    </Screen>
  );
}
