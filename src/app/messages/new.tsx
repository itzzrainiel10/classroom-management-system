import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Caption, Empty, Label, Loading, OfflineNote, Screen } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { useRemote } from '@/hooks/use-remote';
import { useAuth } from '@/lib/auth';
import { fetchContacts, startConversation, type Contact } from '@/lib/messages';

/** People you may message: a student's instructors, or an instructor's students. */
export default function NewMessage() {
  const { role } = useAuth();
  const { data, loading, offline, savedAt, refresh } = useRemote('message-contacts', fetchContacts);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const term = q.trim().toLowerCase();
  const list = (data ?? []).filter(
    (c) => !term || `${c.full_name} ${c.email} ${c.student_number} ${c.section_name} ${c.classes.map((x) => `${x.code} ${x.title} ${x.section}`).join(' ')}`.toLowerCase().includes(term),
  );

  const open = async (c: Contact) => {
    if (c.conversation_id) return router.replace(`/messages/${c.conversation_id}`);
    setBusy(c.user_id);
    try {
      const id = await startConversation(c.user_id, c.classes[0]?.class_id);
      router.replace(`/messages/${id}`);
    } catch (e) {
      Alert.alert('Can’t start the conversation', e instanceof Error ? e.message : 'Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen onRefresh={refresh}>
      <OfflineNote show={offline} savedAt={savedAt} />
      <Caption>{role === 'student' ? 'Your instructors and classmates (from the classes you are enrolled in).' : 'Students enrolled in your classes who use the app.'}</Caption>
      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.muted} />
        <TextInput value={q} onChangeText={setQ} placeholder={role === 'student' ? 'Search name, section or subject' : 'Search name, email, section or subject'} placeholderTextColor={colors.muted} style={styles.searchInput} autoCorrect={false} />
      </View>
      {loading && !data ? <Loading /> : null}
      {data && !list.length ? (
        <Empty
          icon="people-outline"
          title={term ? 'No match' : 'Nobody to message yet'}
          body={role === 'student' ? 'Your instructors and classmates appear here once you are enrolled in a class.' : 'Students appear here once they are enrolled and have signed in to the app.'}
        />
      ) : null}
      {(['instructor', 'student', 'classmate'] as const).flatMap((group) => {
        const people = list.filter((c) => c.role === group);
        if (!people.length) return [];
        return [
          role === 'student' ? <Label key={`h-${group}`}>{group === 'instructor' ? `Instructors (${people.length})` : `Classmates (${people.length})`}</Label> : null,
          ...people.map((c) => <ContactRow key={c.user_id} c={c} busy={busy} onOpen={open} />),
        ];
      })}
    </Screen>
  );
}

function ContactRow({ c, busy, onOpen }: { c: Contact; busy: string | null; onOpen: (c: Contact) => void }) {
  return (
    <>
      {[c].map((c) => (
        <Pressable key={c.user_id} onPress={() => onOpen(c)} disabled={!!busy} style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]} accessibilityRole="button">
          <Avatar name={c.full_name} />
          <View style={{ flex: 1, gap: 1 }}>
            <Text style={styles.name} numberOfLines={1}>
              {c.full_name}
            </Text>
            <Caption numberOfLines={1}>
              {c.role === 'student'
                ? [c.student_number, c.section_name].filter(Boolean).join(' · ') || c.email
                : c.role === 'classmate'
                  ? ['Classmate', c.section_name].filter(Boolean).join(' · ')
                  : 'Instructor'}
            </Caption>
            <Caption numberOfLines={2}>{c.classes.map((x) => `${x.code}${x.section ? ` · ${x.section}` : ''}`).join(', ')}</Caption>
          </View>
          {busy === c.user_id ? <Loading /> : <Ionicons name={c.conversation_id ? 'chatbubbles' : 'chatbubble-outline'} size={20} color={colors.primary} />}
        </Pressable>
      ))}
    </>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, paddingHorizontal: 12 },
    searchInput: { flex: 1, paddingVertical: 11, fontSize: 15.5, color: colors.text },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    name: { fontSize: 15.5, fontWeight: '700', color: colors.text },
  }),
);
