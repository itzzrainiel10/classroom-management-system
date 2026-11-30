import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';

import { Paged } from '@/components/paged';
import { ActivityQuestions } from '@/components/activity-questions';
import { FileChip, openSubmissionFile } from '@/components/submission-panel';
import { Button, Caption, Card, Empty, H1, Label, Loading, OfflineNote, Pill, Row, Screen, Segmented, Stat } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { useRemote } from '@/hooks/use-remote';
import { fetchAssignment, fetchClassDetail } from '@/lib/data';
import { fmtDateTime } from '@/lib/format';
import { fetchSubmissions, reviewSubmission, type Submission } from '@/lib/submissions';

/** Instructor: who turned in an assignment, their files and notes, and a score / feedback for each. */
export default function AssignmentSubmissions() {
  const params = useLocalSearchParams<{ id: string; questions?: string }>();
  const { id } = params;
  const { data, loading, offline, savedAt, refresh } = useRemote(`submissions:${id}`, async () => {
    const assignment = await fetchAssignment(id);
    if (!assignment) return null;
    const [subs, detail] = await Promise.all([fetchSubmissions(id), fetchClassDetail(assignment.class_id)]);
    return { assignment, subs, students: detail.students, cls: detail.cls };
  });
  const [tab, setTab] = useState<'in' | 'missing'>('in');

  if (loading && !data) return <Loading />;
  if (!data) return <Screen><Empty icon="document-text-outline" title="Activity not found" body="It may have been deleted." /></Screen>;
  const { assignment, subs, students, cls } = data;
  const byEmail = new Map(subs.map((s) => [s.student_email.toLowerCase(), s]));
  const missing = students.filter((s) => !byEmail.has(s.email.toLowerCase()));
  const reviewed = subs.filter((s) => s.reviewed_at).length;
  const late = subs.filter((s) => s.late).length;

  return (
    <Screen onRefresh={refresh}>
      <Stack.Screen options={{ title: 'Submissions' }} />
      <OfflineNote show={offline} savedAt={savedAt} />
      <View style={{ gap: 4 }}>
        <Caption>{cls ? `${cls.code} · ${cls.section}` : ''}</Caption>
        <H1>{assignment.title}</H1>
        <Caption>Due {fmtDateTime(assignment.due_at)}</Caption>
      </View>
      {/* After the deadline students can no longer turn in; moving the deadline later reopens it. */}
      {assignment.due_at && Date.now() > new Date(assignment.due_at).getTime() ? (
        <Card tone="gold" style={{ gap: 10 }}>
          <Row style={{ alignItems: 'flex-start' }}>
            <Pill label="Closed" tone="red" icon="lock-closed" />
            <Caption style={{ flex: 1, color: colors.text }}>The deadline has passed, so students can no longer turn in or change their work.</Caption>
          </Row>
          <Button title="Reopen · change deadline" icon="lock-open-outline" small onPress={() => router.push({ pathname: '/instructor/assignment', params: { id: assignment.id } })} />
        </Card>
      ) : (
        // Wraps on narrow phones so the button never runs off the screen.
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 6 }}>
          <Pill label="Open for submissions" tone="green" icon="lock-open" />
          <Button title="Change deadline" icon="calendar-outline" variant="ghost" small onPress={() => router.push({ pathname: '/instructor/assignment', params: { id: assignment.id } })} />
        </Row>
      )}
      <Row style={{ gap: 10 }}>
        <Stat label="Turned in" value={`${subs.length}/${students.length}`} />
        <Stat label="Late" value={String(late)} />
        <Stat label="Reviewed" value={`${reviewed}/${subs.length}`} />
      </Row>
      <Segmented
        options={[
          { label: `Turned in (${subs.length})`, value: 'in' as const },
          { label: `Missing (${missing.length})`, value: 'missing' as const },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'in' ? (
        subs.length ? (
          <Paged items={subs} noun="submissions" render={(s) => <SubmissionCard key={s.id} s={s} onSaved={refresh} />} />
        ) : (
          <Empty icon="cloud-upload-outline" title="Nothing turned in yet" body="Students turn in their work from the app. You get a notification for each one." />
        )
      ) : missing.length ? (
        <Card style={{ gap: 6 }}>
          <Paged items={missing} noun="students" render={(s) => (
            <Row key={s.id} style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{s.full_name || s.email}</Text>
                <Caption>{s.email}</Caption>
              </View>
              <Pill label={assignment.due_at && Date.now() > new Date(assignment.due_at).getTime() ? 'Missing' : 'Not yet'} tone={assignment.due_at && Date.now() > new Date(assignment.due_at).getTime() ? 'red' : 'muted'} />
            </Row>
          )} />
        </Card>
      ) : (
        <Empty icon="checkmark-done-outline" title="Everyone turned it in" body="All enrolled students submitted their work." />
      )}
      {/* Chats come after the submissions. */}
      <Card>
        <ActivityQuestions activityId={assignment.id} initiallyOpen={params.questions === '1'} />
      </Card>
    </Screen>
  );
}

function SubmissionCard({ s, onSaved }: { s: Submission; onSaved: () => void }) {
  const [score, setScore] = useState(s.score != null ? String(s.score) : '');
  const [feedback, setFeedback] = useState(s.feedback);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = score.trim() === '' ? null : Number(score);
    if (n != null && (!Number.isInteger(n) || n < 0 || n > 100)) return Alert.alert('Check the score', 'Give a whole number from 0 to 100, or leave it empty.');
    setBusy(true);
    try {
      await reviewSubmission(s.id, n, feedback);
      onSaved();
    } catch (e) {
      Alert.alert('Not saved', e instanceof Error ? e.message : 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card style={{ gap: 8 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{s.student_name || s.student_email}</Text>
          <Caption>
            {fmtDateTime(s.submitted_at)}
            {s.late ? ' · late' : ''}
          </Caption>
        </View>
        {s.reviewed_at ? <Pill label={s.score != null ? `${s.score}/100` : 'Reviewed'} tone="green" /> : <Pill label={s.late ? 'Late' : 'To review'} tone="gold" />}
      </Row>
      {s.files.map((f) => (
        <FileChip key={f.path} name={f.name} size={f.size} onPress={() => void openSubmissionFile(f)} />
      ))}
      {s.note ? <Text style={styles.note}>“{s.note}”</Text> : null}
      <Label>Review</Label>
      <Row style={{ gap: 10, alignItems: 'flex-start' }}>
        <TextInput value={score} onChangeText={setScore} keyboardType="number-pad" placeholder="Score" placeholderTextColor={colors.muted} style={[styles.input, { width: 90 }]} maxLength={3} accessibilityLabel="Score out of 100" />
        <Caption style={{ marginTop: 12 }}>/ 100 (optional)</Caption>
      </Row>
      <TextInput value={feedback} onChangeText={setFeedback} placeholder="Feedback for the student (optional)" placeholderTextColor={colors.muted} multiline maxLength={2000} style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]} />
      <Button title={s.reviewed_at ? 'Update review' : 'Save review'} icon="checkmark" small onPress={save} loading={busy} />
    </Card>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    name: { fontSize: 15, fontWeight: '800', color: colors.text },
    note: { fontSize: 14, color: colors.text, lineHeight: 20 },
    input: { borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, color: colors.text, backgroundColor: colors.card },
  }),
);
