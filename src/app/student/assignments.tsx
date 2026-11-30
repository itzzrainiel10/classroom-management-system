import { router, Stack, useLocalSearchParams } from 'expo-router';

import { AttachmentList } from '@/components/attachments';
import { Body, Button, Caption, Card, Empty, H2, Label, Loading, OfflineNote, Pill, Row, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useMarkSeen } from '@/hooks/use-seen';
import { ActivityQuestions } from '@/components/activity-questions';
import { CaughtUp, HistoryButton, SectionHeader } from '@/components/list-parts';
import { ClassTag, classStripe } from '@/components/class-color';
import { Paged } from '@/components/paged';
import { SubmissionPanel } from '@/components/submission-panel';
import { doneMark, mySubmission, useStudentHome } from '@/hooks/use-student';
import { markDoneOp, undoDoneOp } from '@/lib/data';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { useOutbox } from '@/lib/outbox';

/**
 * Activities: what you still have to do (open ones, then closed ones whose deadline passed).
 * Everything you turned in or marked done is in History (the clock icon at the top right);
 * `?history=1` opens that History page.
 */
export default function StudentAssignments() {
  const params = useLocalSearchParams<{ activityId?: string; history?: string }>();
  const showHistory = params.history === '1';
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  const { save } = useOutbox();
  const now = Date.now();
  const all = [...(data?.feed.assignments ?? [])].sort((a, b) => (a.due_at ?? '9').localeCompare(b.due_at ?? '9'));
  const todo = all.filter((a) => !doneMark(data, a.id));
  const open = todo.filter((a) => !a.due_at || new Date(a.due_at).getTime() >= now);
  const closed = todo.filter((a) => !!a.due_at && new Date(a.due_at).getTime() < now);
  const history = all.filter((a) => doneMark(data, a.id)).sort((a, b) => (b.due_at ?? '').localeCompare(a.due_at ?? ''));
  // Opened from a notification about a finished activity: show it on top here as well.
  const target = !showHistory && params.activityId ? history.find((a) => a.id === params.activityId) : undefined;
  useMarkSeen('assignments', data ? all.map((a) => a.id) : undefined);
  const openHistory = () => router.push({ pathname: '/student/assignments', params: { history: '1' } });
  const finished = `${history.length} finished activit${history.length === 1 ? 'y' : 'ies'}`;

  return (
    <Screen onRefresh={refresh}>
      <Stack.Screen
        options={{
          title: showHistory ? 'Activity history' : 'Activities',
          headerRight: showHistory ? undefined : () => <HistoryButton onPress={openHistory} count={history.length} what="finished activities" />,
        }}
      />
      <OfflineNote show={offline} savedAt={savedAt} />
      {loading && !data ? <Loading /> : null}

      {showHistory ? (
        <>
          <Caption>Activities you already turned in or marked done, newest deadline first.</Caption>
          {data && !history.length ? <Empty icon="time-outline" title="No history yet" body="Activities you turn in or mark done appear here." /> : null}
          <Paged items={history} noun="activities" render={(a) => renderCard(a)} />
        </>
      ) : (
        <>
          <Caption>Turn in your work before the deadline. Finished activities move to History.</Caption>
          {data && !all.length ? <Empty icon="document-text-outline" title="No activities" body="Activities from your instructors appear here." /> : null}
          {target ? (
            <>
              <SectionHeader title="From your notification" />
              {renderCard(target)}
            </>
          ) : null}
          {open.length ? (
            <>
              <SectionHeader title="To do" count={open.length} />
              <Paged items={open} noun="activities" render={(a) => renderCard(a)} />
            </>
          ) : null}
          {closed.length ? (
            <>
              <SectionHeader title="Closed · deadline passed" count={closed.length} />
              <Paged items={closed} noun="activities" render={(a) => renderCard(a)} />
            </>
          ) : null}
          {data && all.length > 0 && !todo.length ? (
            <CaughtUp
              title="You’re all caught up"
              body={history.length ? `${finished} in History.` : 'Nothing to do right now.'}
              onHistory={history.length ? openHistory : undefined}
            />
          ) : null}
        </>
      )}
    </Screen>
  );

  function renderCard(a: (typeof all)[number]) {
        const done = doneMark(data, a.id);
        const work = mySubmission(data, a.id);
        const late = !done && !!a.due_at && new Date(a.due_at).getTime() < now;
        return (
          <Card key={a.id} style={[{ gap: 6, opacity: done ? 0.75 : 1 }, classStripe(a.class?.code)]}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Label>{done ? 'Done' : late ? 'Closed · deadline passed' : `To do · Due ${fmtDate(a.due_at)}`}</Label>
              {done ? <Pill label="Done" tone="green" /> : late ? <Pill label="Closed" tone="red" icon="lock-closed" /> : null}
            </Row>
            <H2>{a.title}</H2>
            <ClassTag code={a.class?.code} section={a.class?.section} />
            {a.class?.title ? <Caption>{a.class.title}</Caption> : null}
            {a.description ? <Body>{a.description}</Body> : null}
            <AttachmentList items={a.attachments ?? []} />
            <Caption style={late ? { color: colors.danger } : undefined}>Due {fmtDateTime(a.due_at)}</Caption>
            <SubmissionPanel assignmentId={a.id} dueAt={a.due_at} submission={work} onChanged={refresh} />
            {work ? null : done ? (
              <Row style={{ justifyContent: 'space-between' }}>
                <Caption>Marked done {fmtDateTime(done.done_at)}</Caption>
                <Button
                  title="Undo"
                  icon="arrow-undo-outline"
                  variant="ghost"
                  small
                  onPress={() => {
                    const o = undoDoneOp(done.id, a.title);
                    void save(o.op, o.label);
                  }}
                />
              </Row>
            ) : (
              <Button
                title="Mark as done (nothing to turn in)"
                icon="checkmark-circle-outline"
                variant="ghost"
                small
                onPress={() => {
                  const o = markDoneOp(a.id, a.title);
                  void save(o.op, o.label);
                }}
              />
            )}
            {/* Chats come after the submission. */}
            <ActivityQuestions activityId={a.id} initiallyOpen={a.id === params.activityId} />
          </Card>
        );
  }
}
