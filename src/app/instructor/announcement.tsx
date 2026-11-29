import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';

import { AnnouncementCard } from '@/components/announcement-card';
import { MultiClassPicker } from '@/components/pickers';
import { Paged } from '@/components/paged';
import { HistorySection, splitRecent } from '@/components/history-section';
import { Button, Caption, Empty, Field, Label, Loading, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useClasses } from '@/hooks/use-classes';
import { useRemote } from '@/hooks/use-remote';
import { announcementOp, fetchFeed } from '@/lib/data';
import { useAuth } from '@/lib/auth';
import { useOutbox } from '@/lib/outbox';

export default function PostAnnouncement() {
  const params = useLocalSearchParams<{ classId?: string; announcementId?: string }>();
  const { data: classes } = useClasses();
  const { data: feed, loading: feedLoading, error: feedError } = useRemote('feed', fetchFeed);
  const { fullName } = useAuth();
  const { save } = useOutbox();
  // One announcement can go to several classes / sections at once (one copy per section).
  const [classIds, setClassIds] = useState<string[]>(params.classId ? [params.classId] : []);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!classIds.length && classes?.length === 1 && classes[0]) setClassIds([classes[0].id]);
  }, [classes, classIds.length]);

  const chosen = (classes ?? []).filter((c) => classIds.includes(c.id));
  const label = (c: { code: string; section: string }) => [c.code, c.section].filter(Boolean).join(' · ');

  const post = async () => {
    setBusy(true);
    try {
      for (const c of chosen) {
        const o = announcementOp(c.id, { title, message });
        await save(o.op, chosen.length > 1 ? `${o.label} · ${label(c)}` : o.label);
      }
      router.back();
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (!chosen.length) return setError('Choose at least one class / section.');
    if (!title.trim() || !message.trim()) return setError('Add a title and a message.');
    setError(null);
    if (chosen.length === 1) return void post();
    Alert.alert(`Post to ${chosen.length} sections?`, `The same announcement goes to:\n${chosen.map(label).join('\n')}\n\nEach section gets its own copy and its own Messages.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Post', onPress: () => void post() },
    ]);
  };

  const inClasses = (feed?.announcements ?? []).filter((a) => classIds.includes(a.class_id));
  // Opened from a message notification: that announcement goes first with its messages open.
  const target = params.announcementId ? inClasses.find((a) => a.id === params.announcementId) : undefined;
  const announcements = target ? [target, ...inClasses.filter((a) => a.id !== target.id)] : inClasses;
  // The last 7 days on top (always the newest, and the one from a notification); older ones in History.
  const { top, old } = splitRecent(announcements, target?.id);
  const cardOf = (announcement: (typeof announcements)[number], open: boolean) => (
    <AnnouncementCard
      key={announcement.id}
      a={announcement}
      colored
      classLabel={announcement.class ? label(announcement.class) : undefined}
      fallbackName={fullName || 'You'}
      discussionInitiallyOpen={open}
    />
  );

  return (
    <Screen
      footer={
        <Button
          title={chosen.length > 1 ? `Post to ${chosen.length} sections` : 'Post announcement'}
          icon="megaphone"
          loading={busy}
          onPress={submit}
        />
      }>
      <Caption>Post an official announcement to the students of one or more classes. It is shown with your name, the class and the date.</Caption>
      {classes ? <MultiClassPicker classes={classes} value={classIds} onChange={setClassIds} /> : <Loading />}
      <Field label="Announcement title" value={title} onChangeText={setTitle} placeholder="Schedule of the Quiz on HTML Basics" />
      <Field label="Message" value={message} onChangeText={setMessage} placeholder="Please be informed that the quiz on HTML Basics will open on November 5, 2026. You will have 30 minutes to answer 10 questions. Kindly prepare accordingly." multiline />
      {error ? <Caption style={{ color: colors.danger }}>{error}</Caption> : null}
      {feedError && !feed ? <Caption style={{ color: colors.danger }}>{feedError}</Caption> : null}
      {classIds.length && feedLoading && !feed ? <Loading /> : null}
      {announcements.length ? (
        <>
          <Label>{classIds.length > 1 ? 'Announcements in the selected sections · Messages' : 'Class announcements · Messages'}</Label>
          <Paged items={top} noun="announcements" render={(announcement, index) => cardOf(announcement, target ? announcement.id === target.id : index === 0)} />
          <HistorySection count={old.length} hint="Announcements older than a week">
            <Paged items={old} noun="announcements" render={(announcement) => cardOf(announcement, false)} />
          </HistorySection>
        </>
      ) : classIds.length && feed ? (
        <Empty
          icon="megaphone-outline"
          title={classIds.length > 1 ? 'No announcements in these sections yet' : 'No announcements for this section yet'}
          body="Announcements posted to the selected classes and sections will appear here."
        />
      ) : null}
    </Screen>
  );
}
