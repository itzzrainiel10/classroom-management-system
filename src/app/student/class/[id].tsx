import { AttachmentList } from '@/components/attachments';
import { classColor, classStripe } from '@/components/class-color';
import { Paged } from '@/components/paged';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { AnnouncementCard } from '@/components/announcement-card';
import { Body, Button, Caption, Card, Empty, H1, H2, Label, ListCard, ListItem, Loading, OfflineNote, Screen, Segmented } from '@/components/ui';
import { QuizBadge, quizHref } from '@/components/quiz-badge';
import { ActivityQuestions } from '@/components/activity-questions';
import { SubmissionPanel } from '@/components/submission-panel';
import { mySubmission, useStudentHome } from '@/hooks/use-student';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { startConversation } from '@/lib/messages';

export default function StudentClass() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  const [tab, setTab] = useState<'activities' | 'announcements'>('activities');
  const [opening, setOpening] = useState(false);
  if (loading && !data) return <Loading />;
  const cls = data?.classes.find((c) => c.id === id);
  if (!data || !cls) return <Screen><Empty icon="book-outline" title="Class not found" body="Pull down to refresh." /></Screen>;
  const quizzes = data.quizzes.filter((q) => q.class_id === id);
  const assignments = data.feed.assignments.filter((a) => a.class_id === id);
  const announcements = data.feed.announcements.filter((a) => a.class_id === id);

  return (
    <Screen onRefresh={refresh}>
      <Stack.Screen options={{ title: cls.code }} />
      <OfflineNote show={offline} savedAt={savedAt} />
      <View style={{ gap: 4 }}>
        <H1>{cls.code}</H1>
        <Caption>
          {cls.title} · Section {cls.section}
        </Caption>
      </View>
      <Button
        title="Message the instructor"
        icon="chatbubble-ellipses-outline"
        variant="secondary"
        small
        loading={opening}
        onPress={async () => {
          setOpening(true);
          try {
            const conv = await startConversation(cls.instructor_id, cls.id);
            router.push(`/messages/${conv}`);
          } catch (e) {
            Alert.alert('Can’t open messages', e instanceof Error ? e.message : 'Check your connection and try again.');
          } finally {
            setOpening(false);
          }
        }}
      />
      <Segmented
        options={[
          { label: 'Activities', value: 'activities' as const },
          { label: 'Announcements', value: 'announcements' as const },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'activities' ? (
        <>
          <Label>Quizzes</Label>
          {quizzes.length ? (
            <Paged
              items={quizzes}
              noun="quizzes"
              wrap={(c) => <ListCard>{c}</ListCard>}
              render={(q, _i, last) => (
                <ListItem
                  key={q.id}
                  icon="create-outline"
                  accent={classColor(cls?.code)}
                  title={q.title}
                  subtitle={`${q.questions} questions · ${q.time_limit_minutes} minutes · Due ${fmtDate(q.due_at)}`}
                  right={<QuizBadge q={q} />}
                  last={last}
                  onPress={() => router.push(quizHref(q))}
                />
              )}
            />
          ) : (
            <Caption>No quizzes yet.</Caption>
          )}
          <Label>Activities</Label>
          {assignments.length ? (
            <Paged items={assignments} noun="activities" render={(a) => (
              <Card key={a.id} style={[{ gap: 4 }, classStripe(cls?.code)]}>
                <Label>To do · Due {fmtDate(a.due_at)}</Label>
                <H2>{a.title}</H2>
                {a.description ? <Body>{a.description}</Body> : null}
                <AttachmentList items={a.attachments ?? []} />
                <Caption>Due {fmtDateTime(a.due_at)}</Caption>
                <SubmissionPanel assignmentId={a.id} dueAt={a.due_at} submission={mySubmission(data, a.id)} onChanged={refresh} />
                <ActivityQuestions activityId={a.id} />
              </Card>
            )} />
          ) : (
            <Caption>No activities yet.</Caption>
          )}
        </>
      ) : announcements.length ? (
        <Paged items={announcements} noun="announcements" render={(a) => <AnnouncementCard key={a.id} a={a} colored />} />
      ) : (
        <Caption>No announcements yet.</Caption>
      )}
    </Screen>
  );
}
