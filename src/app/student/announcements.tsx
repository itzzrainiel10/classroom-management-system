import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AnnouncementCard } from '@/components/announcement-card';
import { CaughtUp, HistoryButton, SectionHeader } from '@/components/list-parts';
import { Paged } from '@/components/paged';
import { Caption, Empty, Loading, OfflineNote, Screen } from '@/components/ui';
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

/**
 * Announcements: the latest one and any you haven't read yet. Everything you already read is in
 * History (the clock icon at the top right), under Today / This week / Earlier.
 * `?history=1` opens that History page.
 */
export default function StudentAnnouncements() {
  // Opened from a message notification: show that announcement first with its messages open.
  const { announcementId, history } = useLocalSearchParams<{ announcementId?: string; history?: string }>();
  const showHistory = history === '1';
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  const all = [...(data?.feed.announcements ?? [])].sort((x, y) => y.created_at.localeCompare(x.created_at));
  const target = announcementId ? all.find((a) => a.id === announcementId) : undefined;
  const latest = all[0];

  // Which ones were new when the screen opened (kept while it stays open, even after they're marked seen).
  const { seen } = useSeen('announcements');
  const [fresh, setFresh] = useState<Set<string> | null>(null);
  if (fresh === null && seen && data) setFresh(new Set(all.filter((a) => !seen.has(a.id)).map((a) => a.id)));
  useMarkSeen('announcements', fresh && data && !showHistory ? all.map((a) => a.id) : undefined);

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

  // On top: the latest and the new (unread) ones. Already-read ones go into History.
  const rest = all.filter((a) => a.id !== latest?.id && a.id !== target?.id);
  const unread = showHistory ? [] : rest.filter((a) => fresh?.has(a.id));
  const read = showHistory ? all.filter((a) => a.id !== latest?.id) : fresh ? rest.filter((a) => !fresh.has(a.id)) : [];
  const groups = ['Today', 'This week', 'Earlier'].map((g) => ({ g, items: read.filter((a) => groupOf(a.created_at) === g) })).filter((x) => x.items.length);
  const historyList = groups.flatMap((x) => x.items);
  const historyCount = all.length > 1 ? all.length - 1 : 0;

  const openHistory = () => router.push({ pathname: '/student/announcements', params: { history: '1' } });

  return (
    <Screen onRefresh={refresh}>
      <Stack.Screen
        options={{
          title: showHistory ? 'Announcement history' : 'Announcements',
          headerRight: showHistory
            ? undefined
            : () => <HistoryButton onPress={openHistory} count={historyCount} what="older announcements" />,
        }}
      />
      <OfflineNote show={offline} savedAt={savedAt} />
      {loading && !data ? <Loading /> : null}

      {showHistory ? (
        <>
          <Caption>Announcements you already read, newest first.</Caption>
          {data && !historyList.length ? <Empty icon="time-outline" title="No history yet" body="Older announcements appear here once you’ve read them." /> : null}
          <Paged
            items={historyList}
            noun="announcements"
            render={(a, i) => {
              const g = groupOf(a.created_at);
              const first = i === 0 || i % 10 === 0 || groupOf(historyList[i - 1].created_at) !== g;
              return (
                <View key={a.id} style={{ gap: 12 }}>
                  {first ? <SectionHeader title={g} count={groups.find((x) => x.g === g)?.items.length} /> : null}
                  {card(a)}
                </View>
              );
            }}
          />
        </>
      ) : (
        <>
          {data && !all.length ? <Empty icon="megaphone-outline" title="No announcements" body="Updates from your classes appear here." /> : null}

          {/* Opened from a notification: that one first. */}
          {target && target.id !== latest?.id ? (
            <>
              <SectionHeader title="From your notification" />
              {card(target, fresh?.has(target.id) ? 'new' : undefined)}
            </>
          ) : null}

          {latest ? (
            <>
              <SectionHeader title="Latest" />
              {card(latest, 'latest', !!fresh?.has(latest.id))}
            </>
          ) : null}

          {unread.length ? (
            <>
              <SectionHeader title="New" count={unread.length} />
              <Paged items={unread} noun="announcements" render={(a) => card(a, 'new')} />
            </>
          ) : null}

          {/* Nothing else unread: say so, with a way into History. */}
          {data && all.length > 0 && !unread.length ? (
            <CaughtUp
              title="You’re all caught up"
              body={historyCount ? `${historyCount} older announcement${historyCount === 1 ? '' : 's'} in History.` : 'No older announcements yet.'}
              onHistory={historyCount ? openHistory : undefined}
            />
          ) : null}
        </>
      )}
    </Screen>
  );
}
