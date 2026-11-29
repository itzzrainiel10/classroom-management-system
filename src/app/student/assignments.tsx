import { useLocalSearchParams } from 'expo-router';

import { AttachmentList } from '@/components/attachments';
import { Body, Button, Caption, Card, Empty, H2, Label, Loading, OfflineNote, Pill, Row, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useMarkSeen } from '@/hooks/use-seen';
import { ActivityQuestions } from '@/components/activity-questions';
import { HistorySection } from '@/components/history-section';
import { ClassTag, classStripe } from '@/components/class-color';
import { Paged } from '@/components/paged';
import { SubmissionPanel } from '@/components/submission-panel';
import { doneMark, mySubmission, useStudentHome } from '@/hooks/use-student';
import { markDoneOp, undoDoneOp } from '@/lib/data';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { useOutbox } from '@/lib/outbox';

export default function StudentAssignments() {
  const params = useLocalSearchParams<{ activityId?: string }>();
  const { data, loading, offline, savedAt, refresh } = useStudentHome();
  const { save } = useOutbox();
  const now = Date.now();
  const all = [...(data?.feed.assignments ?? [])].sort((a, b) => (a.due_at ?? '9').localeCompare(b.due_at ?? '9'));
  // Still to do on top; done ones (turned in or marked done) go into History.
  const todo = all.filter((a) => !doneMark(data, a.id));
  const history = all.filter((a) => doneMark(data, a.id)).sort((a, b) => (b.due_at ?? '').localeCompare(a.due_at ?? ''));
  useMarkSeen('assignments', data ? all.map((a) => a.id) : undefined);
  return (
    <Screen onRefresh={refresh}>
      <Caption>Keep track of your coursework. Turn in your work before the deadline; done activities leave your To do list.</Caption>
      <OfflineNote show={offline} savedAt={savedAt} />
      {loading && !data ? <Loading /> : null}
      {data && !all.length ? <Empty icon="document-text-outline" title="No activities" body="Activities from your instructors appear here." /> : null}
      {data && all.length > 0 && !todo.length ? <Empty icon="checkmark-done-outline" title="All caught up" body="You have no activities to do. Finished ones are in History below." /> : null}
      <Paged items={todo} noun="activities" render={(a) => renderCard(a)} />
      <HistorySection
        count={history.length}
        hint="Activities you already turned in or marked done"
        initiallyOpen={!!params.activityId && history.some((a) => a.id === params.activityId)}>
        <Paged items={history} noun="activities" render={(a) => renderCard(a)} />
      </HistorySection>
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
