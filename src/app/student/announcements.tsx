import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { AnnouncementCard } from '@/components/announcement-card';
import { HistorySection } from '@/components/history-section';
import { Paged } from '@/components/paged';
import { Caption, Empty, Label, Loading, OfflineNote, Screen } from '@/components/ui';
import { useMarkSeen, useSeen } from '@/hooks/use-seen';
import { useStudentHome } from '@/hooks/use-student';
import type { Announcement } from '@/lib/data';

/** Today / This week / Earlier, by when it was posted. */
function groupOf(iso: string) {
  const d = new Date(iso);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (d >= start) return 'Today';
  const weekAgo = new Date(start);
  weekAgo.setDate(weekAgo.getDate() - 6);
  return d >= weekAgo ? 'This week' : 'Earlier';
}

export default function StudentAnnouncements() {
  // Opened from a message notification: show that announcement first with its messages open.
  const { announcementId } = useLocalSearchParams<{ announcementId?: string }>();
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  const all = [...(data?.feed.announcements ?? [])].sort((x, y) => y.created_at.localeCompare(x.created_at));
  const target = announcementId ? all.find((a) => a.id === announcementId) : undefined;
  const latest = all[0];

  // Which ones were new when the screen opened (kept while it stays open, even after they're marked seen).
  const { seen } = useSeen('announcements');
  const [fresh, setFresh] = useState<Set<string> | null>(null);
  if (fresh === null && seen && data) setFresh(new Set(all.filter((a) => !seen.has(a.id)).map((a) => a.id)));
  useMarkSeen('announcements', fresh && data ? all.map((a) => a.id) : undefined);
  const newCount = fresh?.size ?? 0;

  const card = (a: Announcement, highlight?: 'latest' | 'new', unread = false) => (
    <AnnouncementCard
      key={a.id}
      a={a}
      colored
      highlight={highlight}
      unread={unread}
      classLabel={a.class ? [a.class.code, a.class.section].filter(Boolean).join(' · ') : undefined}
      discussionInitiallyOpen={a.id === announcementId}
    />
  );

  // On top: the latest and the new (unread) ones. Already-read ones go into History,
  // under Today / This week / Earlier.
  const rest = all.filter((a) => a.id !== latest?.id && a.id !== target?.id);
  const unread = rest.filter((a) => fresh?.has(a.id));
  const read = fresh ? rest.filter((a) => !fresh.has(a.id)) : [];
  const groups = ['Today', 'This week', 'Earlier']
    .map((g) => ({ g, items: read.filter((a) => groupOf(a.created_at) === g) }))
    .filter((x) => x.items.length);

  return (
    <Screen onRefresh={refresh}>
      <Caption>
        The latest from your instructors.
        {newCount ? ` ${newCount} new since you last looked.` : ''}
      </Caption>
      <OfflineNote show={offline} savedAt={savedAt} />
      {loading && !data ? <Loading /> : null}
      {data && !all.length ? <Empty icon="megaphone-outline" title="No announcements" body="Updates from your classes appear here." /> : null}

      {/* Opened from a notification: that one first. */}
      {target && target.id !== latest?.id ? card(target, fresh?.has(target.id) ? 'new' : undefined) : null}

      {latest ? card(latest, 'latest', !!fresh?.has(latest.id)) : null}

      {unread.length ? <Label>New</Label> : null}
      <Paged items={unread} noun="announcements" render={(a) => card(a, 'new')} />

      <HistorySection count={read.length} hint="Announcements you already read">
        {/* Read ones, 10 per page, still under Today / This week / Earlier. */}
        <Paged
          items={groups.flatMap((x) => x.items)}
          noun="announcements"
          render={(a, i) => {
            const list = groups.flatMap((x) => x.items);
            const g = groupOf(a.created_at);
            const first = i === 0 || i % 10 === 0 || groupOf(list[i - 1].created_at) !== g;
            return (
              <>
                {first ? <Label>{g}</Label> : null}
                {card(a)}
              </>
            );
          }}
        />
      </HistorySection>
    </Screen>
  );
}
