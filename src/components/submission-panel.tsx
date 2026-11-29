import Ionicons from '@expo/vector-icons/Ionicons';
import * as DocumentPicker from 'expo-document-picker';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, Caption, Pill, Row } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { fmtDateTime } from '@/lib/format';
import {
  MAX_SUBMISSION_FILES,
  MAX_SUBMISSION_MB,
  submissionFileProblem,
  submissionFileUrl,
  submitAssignment,
  unsubmitAssignment,
  uploadSubmissionFile,
  type PickedFile,
  type Submission,
  type SubmissionFile,
} from '@/lib/submissions';

const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export async function openSubmissionFile(f: SubmissionFile) {
  try {
    await WebBrowser.openBrowserAsync(await submissionFileUrl(f));
  } catch (e) {
    Alert.alert('Can’t open the file', e instanceof Error ? e.message : 'Try again.');
  }
}

export function FileChip({ name, size, onPress, onRemove }: { name: string; size?: number | null; onPress?: () => void; onRemove?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={styles.file} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={onPress ? `Open ${name}` : name}>
      <Ionicons name="document-attach-outline" size={16} color={colors.primary} />
      <View style={{ flex: 1 }}>
        <Text style={styles.fileName} numberOfLines={1}>
          {name}
        </Text>
        {size ? <Caption>{fmtSize(size)}</Caption> : null}
      </View>
      {onRemove ? (
        <Pressable onPress={onRemove} hitSlop={8} accessibilityLabel={`Remove ${name}`}>
          <Ionicons name="close-circle" size={20} color={colors.muted} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

/** "Your work" on an assignment: turn in files and/or a note, see the review, unsubmit or resubmit. */
export function SubmissionPanel({
  assignmentId,
  dueAt,
  submission,
  onChanged,
}: {
  assignmentId: string;
  dueAt: string | null;
  submission: Submission | null;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [kept, setKept] = useState<SubmissionFile[]>([]);
  const [picked, setPicked] = useState<PickedFile[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // Closed after the deadline: no turning in, updating or unsubmitting until the instructor moves the deadline.
  const closed = !!dueAt && Date.now() > new Date(dueAt).getTime();

  const start = () => {
    setKept(submission?.files ?? []);
    setNote(submission?.note ?? '');
    setPicked([]);
    setEditing(true);
  };

  const pick = async () => {
    const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true, type: '*/*' });
    if (res.canceled) return;
    const next = [...picked];
    for (const a of res.assets) {
      const f = { uri: a.uri, name: a.name, size: a.size, mimeType: a.mimeType };
      const problem = submissionFileProblem(f);
      if (problem) Alert.alert('Can’t add this file', problem);
      else next.push(f);
    }
    if (kept.length + next.length > MAX_SUBMISSION_FILES) Alert.alert('Too many files', `Turn in up to ${MAX_SUBMISSION_FILES} files.`);
    setPicked(next.slice(0, Math.max(0, MAX_SUBMISSION_FILES - kept.length)));
  };

  const turnIn = async () => {
    if (!kept.length && !picked.length && !note.trim()) return Alert.alert('Nothing to turn in', 'Add a file or write a note.');
    setBusy(true);
    try {
      const uploaded: SubmissionFile[] = [];
      for (const f of picked) uploaded.push(await uploadSubmissionFile(assignmentId, f));
      await submitAssignment(assignmentId, [...kept, ...uploaded], note, submission?.files);
      setEditing(false);
      onChanged();
    } catch (e) {
      Alert.alert('Not turned in', `${e instanceof Error ? e.message : String(e)} Turning in needs an internet connection.`);
    } finally {
      setBusy(false);
    }
  };

  const unsubmit = () =>
    Alert.alert('Unsubmit your work?', 'Your instructor won’t see it until you turn it in again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unsubmit',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await unsubmitAssignment(assignmentId, submission?.files ?? []);
            onChanged();
          } catch (e) {
            Alert.alert('Could not unsubmit', e instanceof Error ? e.message : 'Try again.');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  if (editing && !closed) {
    return (
      <View style={styles.box}>
        <Text style={styles.title}>{submission ? 'Update your work' : 'Turn in your work'}</Text>
        {kept.map((f) => (
          <FileChip key={f.path} name={f.name} size={f.size} onPress={() => void openSubmissionFile(f)} onRemove={() => setKept(kept.filter((x) => x.path !== f.path))} />
        ))}
        {picked.map((f, i) => (
          <FileChip key={`${f.uri}-${i}`} name={f.name} size={f.size} onRemove={() => setPicked(picked.filter((_, j) => j !== i))} />
        ))}
        <Button title="Add files" icon="attach" variant="secondary" small onPress={pick} disabled={busy} />
        <Caption>Photos, PDF, Word, Excel, PowerPoint, text or ZIP · up to {MAX_SUBMISSION_MB} MB each.</Caption>
        <TextInput value={note} onChangeText={setNote} placeholder="Note to your instructor (optional)" placeholderTextColor={colors.muted} multiline maxLength={2000} style={styles.note} />
        <Row>
          <Button title="Cancel" variant="secondary" small style={{ flex: 1 }} onPress={() => setEditing(false)} disabled={busy} />
          <Button title={busy ? (picked.length ? 'Uploading…' : 'Turning in…') : 'Turn in'} icon="cloud-upload-outline" small style={{ flex: 2 }} onPress={turnIn} loading={busy} />
        </Row>
      </View>
    );
  }

  const closedNote = (
    <View style={styles.closed} accessibilityRole="alert">
      <Ionicons name="lock-closed" size={16} color={colors.danger} />
      <Text style={styles.closedText}>
        {submission ? 'Closed: the deadline has passed, so your work can no longer be changed.' : 'Closed: the deadline has passed. Ask your instructor if you need it reopened.'}
      </Text>
    </View>
  );

  if (!submission) {
    return closed ? closedNote : <Button title="Turn in your work" icon="cloud-upload-outline" small onPress={start} />;
  }

  return (
    <View style={styles.box}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={styles.title}>Your work</Text>
        {submission.reviewed_at ? (
          <Pill label={submission.score != null ? `Reviewed · ${submission.score}/100` : 'Reviewed'} tone="green" />
        ) : (
          <Pill label={submission.late ? 'Turned in late' : 'Turned in'} tone={submission.late ? 'gold' : 'green'} />
        )}
      </Row>
      <Caption>Turned in {fmtDateTime(submission.submitted_at)}</Caption>
      {submission.files.map((f) => (
        <FileChip key={f.path} name={f.name} size={f.size} onPress={() => void openSubmissionFile(f)} />
      ))}
      {submission.note ? <Text style={styles.noteText}>“{submission.note}”</Text> : null}
      {submission.reviewed_at && submission.feedback ? (
        <View style={styles.feedback}>
          <Caption style={{ fontWeight: '800', color: colors.text }}>Feedback from your instructor</Caption>
          <Text style={styles.noteText}>{submission.feedback}</Text>
        </View>
      ) : null}
      {closed && !submission.reviewed_at ? closedNote : null}
      {!submission.reviewed_at && !closed ? (
        <Row>
          <Button title="Unsubmit" variant="ghost" small style={{ flex: 1 }} onPress={unsubmit} disabled={busy} />
          <Button title="Edit & resubmit" icon="create-outline" variant="secondary" small style={{ flex: 1 }} onPress={start} disabled={busy} />
        </Row>
      ) : null}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    box: { gap: 8, padding: 12, borderRadius: radius.md, backgroundColor: colors.background, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    title: { fontSize: 14.5, fontWeight: '800', color: colors.text },
    file: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 10, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    fileName: { fontWeight: '600', color: colors.text },
    note: { minHeight: 70, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, padding: 10, fontSize: 14.5, color: colors.text, textAlignVertical: 'top', backgroundColor: colors.card },
    noteText: { fontSize: 14, color: colors.text, lineHeight: 20 },
    closed: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 10, backgroundColor: colors.dangerSoft, borderWidth: 1, borderColor: colors.dangerLine },
    closedText: { flex: 1, color: colors.danger, fontSize: 13.5, fontWeight: '700', lineHeight: 18 },
    feedback: { gap: 2, padding: 10, borderRadius: 10, backgroundColor: colors.goldSoft },
  }),
);
