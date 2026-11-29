import Ionicons from '@expo/vector-icons/Ionicons';
import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { defaultDue, DueDateField, MultiClassPicker } from '@/components/pickers';
import { classColor } from '@/components/class-color';
import { Paged } from '@/components/paged';
import { HistorySection, isPastDue } from '@/components/history-section';
import { Button, Caption, Card, Empty, Field, H2, Label, ListCard, ListItem, Loading, Row, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useClasses } from '@/hooks/use-classes';
import { useRemote } from '@/hooks/use-remote';
import {
  assignmentOp,
  fetchAssignment,
  fetchFeed,
  fmtSize,
  MAX_ATTACHMENT_MB,
  removeAssignmentFiles,
  updateAssignmentOp,
  uploadAssignmentFiles,
  type Attachment,
} from '@/lib/data';
import { fmtDateTime } from '@/lib/format';
import { useOutbox } from '@/lib/outbox';

/** Post a new assignment, or edit a posted one (`id` param). */
export default function PostAssignment() {
  const params = useLocalSearchParams<{ classId?: string; id?: string }>();
  const editing = Boolean(params.id);
  const { data: classes } = useClasses();
  const { save } = useOutbox();
  const { data: feed } = useRemote('feed', fetchFeed);
  /** The activity's section (when editing). */
  const [classId, setClassId] = useState<string | null>(params.classId ?? null);
  /** Sections to post a new activity to (one or more). */
  const [classIds, setClassIds] = useState<string[]>(params.classId ? [params.classId] : []);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [due, setDue] = useState(defaultDue(7));
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<DocumentPicker.DocumentPickerAsset[]>([]);
  /** Files already on the assignment (when editing). */
  const [kept, setKept] = useState<Attachment[]>([]);
  const [removed, setRemoved] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(editing);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!params.id) return;
    fetchAssignment(params.id)
      .then((a) => {
        if (!a) return setMissing(true);
        setClassId(a.class_id);
        setTitle(a.title);
        setDescription(a.description);
        if (a.due_at) setDue(a.due_at);
        setKept(a.attachments ?? []);
      })
      .catch(() => setError('You need to be online to edit an activity.'))
      .finally(() => setLoading(false));
  }, [params.id]);

  useEffect(() => {
    if (!editing && !classIds.length && classes?.length === 1 && classes[0]) setClassIds([classes[0].id]);
  }, [classes, classIds.length, editing]);

  const pick = async () => {
    const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true, type: '*/*' });
    if (res.canceled) return;
    const big = res.assets.find((a) => (a.size ?? 0) > MAX_ATTACHMENT_MB * 1024 * 1024);
    if (big) return setError(`“${big.name}” is larger than ${MAX_ATTACHMENT_MB} MB.`);
    setError(null);
    setFiles([...files, ...res.assets]);
  };

  const chosen = (classes ?? []).filter((c) => classIds.includes(c.id));
  const sectionLabel = (c: { code: string; section: string }) => `${c.code} · ${c.section}`;

  const save_ = async () => {
    setBusy(true);
    setError(null);
    try {
      // Files go up first (needs internet); the activity itself can still be queued offline.
      if (editing) {
        const id = params.id!;
        const added = files.length ? await uploadAssignmentFiles(classId!, id, files) : [];
        const o = updateAssignmentOp(id, { title, description, due_at: due, attachments: [...kept, ...added] });
        await save(o.op, o.label);
        // Files taken off the assignment are deleted too (ignored when offline).
        await removeAssignmentFiles(removed).catch(() => {});
      } else {
        // One copy per section: each has its own submissions and chats.
        for (const c of chosen) {
          const id = Crypto.randomUUID();
          const added = files.length ? await uploadAssignmentFiles(c.id, id, files) : [];
          const o = assignmentOp(c.id, { title, description, due_at: due }, { id, attachments: added });
          await save(o.op, chosen.length > 1 ? `${o.label} · ${sectionLabel(c)}` : o.label);
        }
      }
      router.back();
    } catch (e) {
      setError(`${e instanceof Error ? e.message : String(e)} Attachments need an internet connection.`);
      setBusy(false);
    }
  };

  const submit = () => {
    if (editing ? !classId : !chosen.length) return setError('Choose at least one class / section.');
    if (!title.trim()) return setError('Give the activity a title.');
    if (editing || chosen.length === 1) return void save_();
    Alert.alert(`Post to ${chosen.length} sections?`, `The same activity goes to:\n${chosen.map(sectionLabel).join('\n')}\n\nEach section gets its own copy, with its own submissions and chats.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Post', onPress: () => void save_() },
    ]);
  };

  if (loading) return <Loading />;
  if (missing) return <Screen><Empty icon="alert-circle-outline" title="Activity not found" body="It may have been deleted." /></Screen>;
  const cls = classes?.find((c) => c.id === classId);

  return (
    <Screen
      footer={
        <Button
          title={busy ? (files.length ? 'Uploading files…' : 'Saving…') : editing ? 'Save changes' : chosen.length > 1 ? `Post to ${chosen.length} sections` : 'Post to class'}
          icon={editing ? 'checkmark' : 'send'}
          onPress={submit}
          loading={busy}
        />
      }>
      <Stack.Screen options={{ title: editing ? 'Edit activity' : 'Post activity' }} />
      {editing ? (
        <Card style={{ gap: 4 }}>
          <Label>Class / Section</Label>
          <H2>{cls ? `${cls.code} · ${cls.section}` : '—'}</H2>
          <Caption>Students see the changes in their class right away.</Caption>
          <Button title="View submissions" icon="folder-open-outline" variant="secondary" small onPress={() => router.push({ pathname: '/instructor/submissions/[id]', params: { id: params.id! } })} />
        </Card>
      ) : (
        <>
          <Caption>Share the next learning activity. Choose one or more sections; students see it in their class right away.</Caption>
          {classes ? <MultiClassPicker classes={classes} value={classIds} onChange={setClassIds} /> : <Loading />}
        </>
      )}
      <Field label="Activity title" value={title} onChangeText={setTitle} placeholder="Build your first HTML page" />
      <Field label="Description" value={description} onChangeText={setDescription} placeholder="Create a page with a heading, paragraph, and a link. Submit your HTML document." multiline />
      <Label>Attachments (optional)</Label>
      <Card tone="soft" style={{ gap: 8 }}>
        {!kept.length && !files.length ? <Caption>No files yet.</Caption> : null}
        {kept.map((a) => (
          <Row key={a.path} style={{ backgroundColor: colors.card, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }}>
            <Ionicons name="document-attach-outline" size={16} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ fontWeight: '600', color: colors.text }}>
                {a.name}
              </Text>
              <Caption>{a.size ? `${fmtSize(a.size)} · ` : ''}attached</Caption>
            </View>
            <Pressable
              onPress={() => {
                setKept(kept.filter((x) => x.path !== a.path));
                setRemoved([...removed, a]);
              }}
              hitSlop={8}
              accessibilityLabel={`Remove ${a.name}`}>
              <Ionicons name="close-circle" size={20} color={colors.muted} />
            </Pressable>
          </Row>
        ))}
        {files.map((f, i) => (
          <Row key={`${f.uri}-${i}`} style={{ backgroundColor: colors.card, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }}>
            <Ionicons name="document-attach-outline" size={16} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ fontWeight: '600', color: colors.text }}>
                {f.name}
              </Text>
              <Caption>{f.size ? `${fmtSize(f.size)} · ` : ''}{editing ? 'new' : ''}</Caption>
            </View>
            <Pressable onPress={() => setFiles(files.filter((_, j) => j !== i))} hitSlop={8} accessibilityLabel={`Remove ${f.name}`}>
              <Ionicons name="close-circle" size={20} color={colors.muted} />
            </Pressable>
          </Row>
        ))}
        <Button title={kept.length || files.length ? 'Attach more files' : 'Attach files'} icon="attach" variant="secondary" small onPress={pick} disabled={busy} />
        <Caption>PDF, Word, PowerPoint, Excel, images or ZIP · up to {MAX_ATTACHMENT_MB} MB each.</Caption>
      </Card>
      <DueDateField label="Deadline (required)" value={due} onChange={setDue} />
      {/* Students can only turn in before the deadline; a later deadline reopens a closed activity. */}
      {new Date(due).getTime() <= Date.now() ? (
        <Caption style={{ color: colors.danger, fontWeight: '700' }}>This deadline has already passed, so students can’t turn in. Move it to a later date to reopen the activity.</Caption>
      ) : editing ? (
        <Caption>Students can turn in until this deadline. After it, the activity closes.</Caption>
      ) : null}
      {error ? <Caption style={{ color: colors.danger }}>{error}</Caption> : null}
      {!editing && classIds.length ? <PostedAssignments items={(feed?.assignments ?? []).filter((a) => classIds.includes(a.class_id))} /> : null}
    </Screen>
  );
}

/** Assignments already posted to the chosen class: tap one to edit it. */
type PostedItem = { id: string; title: string; due_at: string | null; class_id?: string; class?: { code: string; section?: string } | null; attachments?: Attachment[] };

/** Open activities on top; closed ones (deadline passed) in History, where they can be reopened. */
function PostedAssignments({ items }: { items: PostedItem[] }) {
  if (!items.length) return null;
  const open = items.filter((a) => !isPastDue(a.due_at));
  const closed = items.filter((a) => isPastDue(a.due_at)).sort((a, b) => (b.due_at ?? '').localeCompare(a.due_at ?? ''));
  return (
    <>
      {open.length ? (
        <>
          <Label>Open activities · tap to edit</Label>
          <PostedList items={open} />
        </>
      ) : (
        <Caption>No open activities. Closed ones are in History.</Caption>
      )}
      <HistorySection count={closed.length} hint="Closed activities · tap one to reopen or edit it">
        <PostedList items={closed} />
      </HistorySection>
    </>
  );
}

function PostedList({ items }: { items: PostedItem[] }) {
  return (
      <Paged items={items} noun="activities" wrap={(c) => <ListCard>{c}</ListCard>} render={(a, _i, last) => (
          <ListItem
            key={a.id}
            icon="document-attach-outline"
            title={a.title}
            subtitle={`Due ${fmtDateTime(a.due_at)}${a.attachments?.length ? ` · ${a.attachments.length} file${a.attachments.length === 1 ? '' : 's'}` : ''}`}
            right={<Ionicons name="create-outline" size={18} color={colors.primary} />}
            onPress={() => router.push({ pathname: '/instructor/assignment', params: { id: a.id } })}
            last={last}
            accent={a.class?.code ? classColor(a.class.code) : undefined}
          />
        )} />
  );
}
