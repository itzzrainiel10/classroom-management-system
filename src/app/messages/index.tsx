import Ionicons from '@expo/vector-icons/Ionicons';
import { Paged } from '@/components/paged';
import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';

import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { activeAgo, isOnline, useContactsPresence } from '@/lib/presence';
import { TabHero } from '@/components/hero';
import { MenuSheet } from '@/components/menu-sheet';
import { Caption, Empty, Label, Loading, OfflineNote, Screen, Segmented } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { useRemote } from '@/hooks/use-remote';
import { useAuth } from '@/lib/auth';
import { deleteConversation, fetchConversations, roleLabel, searchMessages, setArchived, shortTime, type Conversation } from '@/lib/messages';

/** Opened as its own page (e.g. from a link); the Messages tab in the bottom bar uses ConversationList. */
export default function Conversations() {
  return <ConversationList />;
}

/**
 * Conversation list: search, inbox / archived, unread counts. Updates live. `inTab`: shown as the
 * Messages tab of the bottom bar, with the same green header as the other tabs.
 */
export function ConversationList({ inTab = false }: { inTab?: boolean }) {
  const { userId, role } = useAuth();
  const { data, loading, offline, savedAt, refresh } = useRemote('conversations', fetchConversations);
  const [tab, setTab] = useState<'inbox' | 'archived'>('inbox');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Awaited<ReturnType<typeof searchMessages>>>([]);

  // Message text search (server), after a short pause in typing.
  useEffect(() => {
    if (q.trim().length < 2) return setHits([]);
    const t = setTimeout(() => {
      searchMessages(q)
        .then(setHits)
        .catch(() => setHits([]));
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  const term = q.trim().toLowerCase();
  // A conversation shows up once someone has written in it.
  const list = (data ?? [])
    .filter((c) => !!c.last_message_at)
    .filter((c) => (tab === 'archived' ? c.archived : !c.archived))
    .filter((c) => !term || `${c.other_name} ${c.class_label} ${c.classes.map((x) => x.code).join(' ')} ${c.last_message_preview}`.toLowerCase().includes(term));
  const archivedCount = (data ?? []).filter((c) => c.archived && !!c.last_message_at).length;
  const byId = new Map((data ?? []).map((c) => [c.id, c]));
  // Green dot on people who have the app (or website) open right now.
  const presence = useContactsPresence();

  const page = (
    <Screen onRefresh={refresh}>
      {inTab ? (
        <TabHero
          role={role === 'student' ? 'student' : 'instructor'}
          title="Messages"
          subtitle={role === 'student' ? 'Talk privately with your instructors and classmates' : 'Private messages from your students'}
          right={
            // New message, at the top right beside the title.
            <Pressable
              onPress={() => router.push('/messages/new')}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="New message"
              style={({ pressed }) => [styles.newIcon, pressed && { opacity: 0.8 }]}>
              <Ionicons name="create-outline" size={22} color={colors.onPrimary} />
            </Pressable>
          }
        />
      ) : (
        <Stack.Screen
          options={{
            headerRight: () => (
              <Pressable onPress={() => router.push('/messages/new')} hitSlop={10} accessibilityRole="button" accessibilityLabel="New message">
                <Ionicons name="create-outline" size={24} color={colors.primary} />
              </Pressable>
            ),
          }}
        />
      )}
      <OfflineNote show={offline} savedAt={savedAt} />
      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.muted} />
        <TextInput value={q} onChangeText={setQ} placeholder="Search people, subjects or messages" placeholderTextColor={colors.muted} style={styles.searchInput} autoCorrect={false} />
        {q ? (
          <Pressable onPress={() => setQ('')} hitSlop={8} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {archivedCount || tab === 'archived' ? (
        <Segmented
          options={[
            { label: 'Inbox', value: 'inbox' as const },
            { label: `Archived (${archivedCount})`, value: 'archived' as const },
          ]}
          value={tab}
          onChange={setTab}
        />
      ) : null}

      {loading && !data ? <Loading /> : null}
      {data && !list.length && !hits.length ? (
        term ? (
          <Empty icon="search-outline" title="No match" body="Try another name, subject or word." />
        ) : tab === 'archived' ? (
          <Empty icon="archive-outline" title="No archived conversations" body="Archived conversations come back when a new message arrives." />
        ) : (
          <Empty
            icon="chatbubbles-outline"
            title="No messages yet"
            body={role === 'student' ? 'Message your instructors or classmates privately.' : 'Message a student in your classes privately.'}
          />
        )
      ) : null}

      <Paged items={list} noun="conversations" resetKey={`${q}|${tab}`} render={(c) => <Row key={c.id} c={c} me={userId} onChanged={refresh} online={isOnline(presence.get(c.other_id))} lastSeen={presence.get(c.other_id) ?? null} />} />

      {hits.length ? (
        <>
          <Label>Messages containing “{q.trim()}”</Label>
          {hits.map((h) => {
            const c = byId.get(h.conversation_id);
            return (
              <Pressable key={h.message_id} onPress={() => router.push(`/messages/${h.conversation_id}`)} style={({ pressed }) => [styles.hit, pressed && { opacity: 0.7 }]}>
                <Text style={styles.name} numberOfLines={1}>
                  {c?.other_name ?? 'Conversation'}
                </Text>
                <Caption numberOfLines={2}>
                  {h.sender_id === userId ? 'You: ' : ''}
                  {h.body}
                </Caption>
                <Caption>{shortTime(h.created_at)}</Caption>
              </Pressable>
            );
          })}
        </>
      ) : null}

    </Screen>
  );
  return inTab ? (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.primary }} edges={['top']}>
      {page}
    </SafeAreaView>
  ) : (
    page
  );
}

/** Swipe left for Archive / Delete. */
function Row({ c, me, onChanged, online = false, lastSeen = null }: { c: Conversation; me: string | null; onChanged: () => void; online?: boolean; lastSeen?: string | null }) {
  const swipe = useRef<SwipeableMethods>(null);
  const [dots, setDots] = useState(false);
  const remove = () =>
    Alert.alert(`Delete the conversation with ${c.other_name}?`, 'It is removed for you only. They keep their copy, and new messages will appear here again.', [
      { text: 'Cancel', style: 'cancel', onPress: () => swipe.current?.close() },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteConversation(c.id);
            onChanged();
          } catch (e) {
            swipe.current?.close();
            Alert.alert('Could not delete', e instanceof Error ? e.message : 'Check your connection and try again.');
          }
        },
      },
    ]);
  const archive = async () => {
    swipe.current?.close();
    try {
      await setArchived(c.id, !c.archived);
      onChanged();
    } catch (e) {
      Alert.alert('Could not change it', e instanceof Error ? e.message : 'Try again.');
    }
  };
  return (
    <Swipeable
      ref={swipe}
      friction={2}
      rightThreshold={40}
      overshootRight={false}
      renderRightActions={() => (
        <View style={styles.actions}>
          <Pressable onPress={archive} style={[styles.action, { backgroundColor: colors.slate }]} accessibilityRole="button" accessibilityLabel={c.archived ? 'Unarchive' : 'Archive'}>
            <Ionicons name={c.archived ? 'arrow-undo-outline' : 'archive-outline'} size={20} color="#fff" />
            <Text style={styles.actionText}>{c.archived ? 'Unarchive' : 'Archive'}</Text>
          </Pressable>
          <Pressable onPress={remove} style={[styles.action, { backgroundColor: colors.danger }]} accessibilityRole="button" accessibilityLabel="Delete conversation">
            <Ionicons name="trash-outline" size={20} color="#fff" />
            <Text style={styles.actionText}>Delete</Text>
          </Pressable>
        </View>
      )}>
      <RowBody c={c} me={me} online={online} lastSeen={lastSeen} onMore={() => setDots(true)} />
      <MenuSheet
        visible={dots}
        title={c.other_name}
        onClose={() => setDots(false)}
        items={[
          { label: c.archived ? 'Unarchive' : 'Archive', icon: c.archived ? 'arrow-undo-outline' : 'archive-outline', onPress: () => void archive() },
          { label: 'Delete conversation', icon: 'trash-outline', danger: true, onPress: remove },
        ]}
      />
    </Swipeable>
  );
}

function RowBody({ c, me, onMore, online = false, lastSeen = null }: { c: Conversation; me: string | null; onMore: () => void; online?: boolean; lastSeen?: string | null }) {
  const unread = c.unread > 0;
  const subject = c.class_label || c.classes[0]?.code || '';
  return (
    <Pressable
      onPress={() => router.push(`/messages/${c.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${c.other_name}${unread ? `, ${c.unread} unread` : ''}`}
      style={({ pressed }) => [styles.row, unread && styles.rowUnread, pressed && { opacity: 0.8 }]}>
      <Avatar name={c.other_name} online={online} />
      <View style={{ flex: 1, gap: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={[styles.name, unread && { fontWeight: '900' }]} numberOfLines={1}>
            {c.other_name}
          </Text>
          <Text style={styles.time}>{shortTime(c.last_message_at ?? c.created_at)}</Text>
          <Pressable onPress={onMore} hitSlop={10} accessibilityLabel={`More for ${c.other_name}: archive or delete`}>
            <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
          </Pressable>
        </View>
        {/* Online shows as the green dot on the avatar only; otherwise when they were last active. Then role and subject. */}
        <Caption numberOfLines={1}>
          {!online && lastSeen ? <Text style={styles.away}>{activeAgo(lastSeen)} · </Text> : null}
          {roleLabel(c)}
          {subject ? ` · ${subject}` : ''}
        </Caption>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={[styles.preview, unread && { color: colors.text, fontWeight: '700' }]} numberOfLines={1}>
            {c.last_message_preview ? `${c.last_sender_id === me ? 'You: ' : ''}${c.last_message_preview}` : 'No messages yet'}
          </Text>
          {unread ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{c.unread > 99 ? '99+' : c.unread}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, paddingHorizontal: 12 },
    searchInput: { flex: 1, paddingVertical: 11, fontSize: 15.5, color: colors.text },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    rowUnread: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
    name: { flex: 1, fontSize: 15.5, fontWeight: '700', color: colors.text },
    time: { fontSize: 12, color: colors.textSoft },
    away: { color: colors.textSoft, fontWeight: '700' },
    preview: { flex: 1, fontSize: 13.5, color: colors.textSoft },
    badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    badgeText: { color: colors.onPrimary, fontSize: 12, fontWeight: '800' },
    hit: { padding: 12, borderRadius: radius.md, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: 2 },
    newIcon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
    actions: { flexDirection: 'row', marginLeft: 8, gap: 6 },
    action: { width: 82, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', gap: 4 },
    actionText: { color: '#fff', fontWeight: '800', fontSize: 12.5 },
  }),
);
