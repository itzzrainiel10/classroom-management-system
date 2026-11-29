import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';

import { Avatar } from '@/components/avatar';
import { ReactionsSheet, type Reactor } from '@/components/reactions-sheet';
import { Caption, useRevealInput } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { useAuth } from '@/lib/auth';
import {
  deleteThreadMessage,
  fetchAnnouncementMentionOptions,
  fetchReactorNames,
  fetchThreadMessages,
  reactThreadMessage,
  sendThreadMessage,
  threadInfo,
  type AnnouncementMentionOption,
  type AnnouncementMessage,
  type ThreadKind,
} from '@/lib/data';
import { REACTIONS, shortTime } from '@/lib/messages';
import { useLayout } from '@/lib/responsive';
import { supabase } from '@/lib/supabase';

const hasMentionToken = (message: string, name: string) => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)@${escaped}(?=$|\\s|[,.;!?])`, 'i').test(message);
};

const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
};

/**
 * A class discussion styled like Messages (bubbles, long press to react or delete): under an
 * announcement, or the questions on an activity (`kind="activity"`, `announcementId` = the activity id).
 */
export function AnnouncementChat({ announcementId, kind = 'announcement' }: { announcementId: string; kind?: ThreadKind }) {
  const t = threadInfo(kind);
  const { userId, role } = useAuth();
  const [messages, setMessages] = useState<AnnouncementMessage[]>([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<AnnouncementMessage | null>(null);
  /** Names of everyone who reacted (user id → name), for "who reacted". */
  const [names, setNames] = useState<Record<string, string>>({});
  const [who, setWho] = useState<Reactor[] | null>(null);
  const [mentionOptions, setMentionOptions] = useState<AnnouncementMentionOption[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [selectedMentions, setSelectedMentions] = useState<AnnouncementMentionOption[]>([]);

  // The messages scroll in their own box, newest at the bottom right above the input (like Messages).
  // It stays on the newest message unless the person scrolled up to read older ones.
  const { height } = useLayout();
  const revealInput = useRevealInput();
  const listRef = useRef<ScrollViewInstance>(null);
  const atBottom = useRef(true);
  const toBottom = (animated = false) => requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated }));
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => atBottom.current && toBottom());
    return () => sub.remove();
  }, []);

  const load = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const [list, reactorNames] = await Promise.all([fetchThreadMessages(kind, announcementId), fetchReactorNames(kind, announcementId)]);
      setMessages(list);
      setNames(reactorNames);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load messages.');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [announcementId, kind]);

  useEffect(() => {
    void load(true);
    if (kind === 'announcement') void fetchAnnouncementMentionOptions(announcementId).then(setMentionOptions).catch(() => {});
    const client = supabase;
    if (!client) return;
    const channel = client
      .channel(`${kind}-chat-${announcementId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: t.table, filter: `${t.fk}=eq.${announcementId}` }, () => void load())
      .on('postgres_changes', { event: '*', schema: 'public', table: t.reactions, filter: `${t.fk}=eq.${announcementId}` }, () => void load())
      .subscribe();
    const refresh = setInterval(() => void load(), 15_000);
    return () => {
      clearInterval(refresh);
      void client.removeChannel(channel);
    };
  }, [announcementId, load, kind, t.table, t.fk, t.reactions]);

  const send = async () => {
    const message = text.trim();
    if (!message || sending || !supabase) return;
    const mentionedUserIds = selectedMentions.filter((m) => hasMentionToken(message, m.full_name)).map((m) => m.user_id);
    setSending(true);
    setError(null);
    try {
      const sent = await sendThreadMessage(kind, announcementId, message, mentionedUserIds);
      setMessages((cur) => (cur.some((x) => x.id === sent.id) ? cur : [...cur, { ...sent, reactions: [] }]));
      setText('');
      atBottom.current = true;
      toBottom(true);
      setSelectedMentions([]);
      setMentionQuery(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send your message.');
    } finally {
      setSending(false);
    }
  };

  /** One reaction per person, like Messenger: the same emoji again removes it. */
  const react = async (m: AnnouncementMessage, emoji: string) => {
    setMenu(null);
    const prev = m.reactions?.find((r) => r.user_id === userId)?.emoji ?? null;
    const next = prev === emoji ? null : emoji;
    setMessages((cur) =>
      cur.map((x) =>
        x.id !== m.id ? x : { ...x, reactions: [...(x.reactions ?? []).filter((r) => r.user_id !== userId), ...(next && userId ? [{ user_id: userId, emoji: next }] : [])] },
      ),
    );
    try {
      await reactThreadMessage(kind, m.id, next);
    } catch (e) {
      void load();
      Alert.alert('Reaction not saved', e instanceof Error ? e.message : 'Check your connection and try again.');
    }
  };

  const remove = (m: AnnouncementMessage) => {
    setMenu(null);
    Alert.alert('Delete this message?', 'It will be removed for everyone in the class.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteThreadMessage(kind, m.id);
            void load();
          } catch (e) {
            Alert.alert('Could not delete', e instanceof Error ? e.message : 'Check your connection and try again.');
          }
        },
      },
    ]);
  };

  const updateText = (value: string) => {
    setText(value);
    setSelectedMentions((cur) => cur.filter((m) => hasMentionToken(value, m.full_name)));
    const match = value.match(/(^|\s)@([^\s@]*)$/);
    setMentionQuery(kind === 'announcement' && match ? match[2] : null);
  };

  const selectMention = (mention: AnnouncementMentionOption) => {
    const match = text.match(/(^|\s)@([^\s@]*)$/);
    if (!match) return;
    const tokenStart = text.length - match[0].length + match[1].length;
    const name = mention.full_name.trim().replace(/\s+/g, ' ');
    setText(`${text.slice(0, tokenStart)}@${name} `);
    setMentionQuery(null);
    setSelectedMentions((cur) => (cur.some((x) => x.user_id === mention.user_id) ? cur : [...cur, mention]));
  };

  const matching = mentionQuery === null ? [] : mentionOptions.filter((m) => m.full_name.toLowerCase().replace(/\s+/g, ' ').includes(mentionQuery.toLowerCase().replace(/\s+/g, ' ')));
  const suggestions = mentionQuery === null ? [] : (matching.length ? matching : mentionOptions).slice(0, 6);
  const shown = messages;
  /** Who reacted to a message, with names (you, then from the class list, then from who posted here). */
  const reactorsOf = (m: AnnouncementMessage): Reactor[] =>
    (m.reactions ?? []).map((r) => ({
      userId: r.user_id,
      emoji: r.emoji,
      mine: r.user_id === userId,
      name:
        r.user_id === userId
          ? 'You'
          : names[r.user_id] ?? mentionOptions.find((o) => o.user_id === r.user_id)?.full_name ?? messages.find((x) => x.author_id === r.user_id)?.author_name ?? 'Class member',
    }));
  const canDelete = (m: AnnouncementMessage) => m.author_id === userId || role === 'instructor';

  return (
    <View style={styles.container}>
      <View style={styles.heading}>
        <Ionicons name="chatbubbles-outline" size={17} color={colors.primary} />
        <Text style={styles.headingText}>{kind === 'activity' ? 'Chats' : 'Messages'}</Text>
        <Text style={styles.count}>{messages.filter((m) => !m.deleted_at).length}</Text>
      </View>
      <Caption>Long press a message to react{role === 'instructor' ? ' or delete it' : ' or delete yours'}.</Caption>

      {loading && !messages.length ? <ActivityIndicator color={colors.primary} /> : null}
      {!loading && !messages.length && !error ? (
        <Caption>{kind === 'activity' ? (role === 'student' ? 'Have a question about this activity? Chat here; your instructor and classmates can answer.' : 'No chats yet. Students can ask about this activity here.') : 'No messages yet. Ask a question or say something to the class.'}</Caption>
      ) : null}

      {shown.length ? (
      <ScrollView
        ref={listRef}
        style={{ maxHeight: Math.max(220, Math.min(440, height * 0.45)) }}
        contentContainerStyle={{ paddingVertical: 4, gap: 6 }}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          atBottom.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 40;
        }}
        onContentSizeChange={() => atBottom.current && toBottom()}>
      {shown.map((m, i) => {
        const own = m.author_id === userId;
        const prev = shown[i - 1];
        const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
        // Consecutive messages from the same person are grouped (name and avatar once).
        const sameAuthor = !newDay && prev?.author_id === m.author_id && !prev?.deleted_at;
        const counts = (m.reactions ?? []).reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.emoji]: (acc[r.emoji] ?? 0) + 1 }), {});
        const total = (m.reactions ?? []).length;
        return (
          <View key={m.id}>
            {newDay ? <Text style={styles.day}>{dayLabel(m.created_at)}</Text> : null}
            <View style={[styles.row, own && styles.rowOwn]}>
              {!own ? <View style={{ width: 30 }}>{!sameAuthor ? <Avatar name={m.author_name} size={30} /> : null}</View> : null}
              <View style={{ maxWidth: '80%', alignItems: own ? 'flex-end' : 'flex-start' }}>
                {!own && !sameAuthor ? <Text style={styles.author}>{m.author_name}</Text> : null}
                {m.deleted_at ? (
                  <View style={[styles.bubble, styles.deleted]}>
                    <Text style={styles.deletedText}>{own ? 'You deleted a message' : 'Message deleted'}</Text>
                  </View>
                ) : (
                  <Pressable
                    onLongPress={() => setMenu(m)}
                    delayLongPress={300}
                    accessibilityRole="button"
                    accessibilityLabel={`Message from ${own ? 'you' : m.author_name}: ${m.message}`}
                    accessibilityHint="Long press to react or delete"
                    style={[styles.bubble, own ? styles.mine : styles.theirs]}>
                    <Text style={[styles.body, own && { color: colors.onPrimary }]}>{m.message}</Text>
                    <Text style={[styles.time, own && { color: colors.onPrimarySoft }]}>{shortTime(m.created_at)}</Text>
                  </Pressable>
                )}
                {total && !m.deleted_at ? (
                  <Pressable
                    onPress={() => setWho(reactorsOf(m))}
                    hitSlop={8}
                    style={styles.reactions}
                    accessibilityRole="button"
                    accessibilityLabel={`${total} ${total === 1 ? 'reaction' : 'reactions'}. Show who reacted`}>
                    <Text style={styles.reactionsText}>
                      {Object.keys(counts).join('')}
                      {total > 1 ? ` ${total}` : ''}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>
        );
      })}
      </ScrollView>
      ) : null}

      {error ? <Caption style={{ color: colors.danger }}>{error}</Caption> : null}
      {mentionQuery !== null ? (
        <View style={styles.mentions}>
          {!mentionOptions.length ? <Caption>No active members are linked to this class.</Caption> : null}
          {mentionOptions.length && !matching.length && mentionQuery ? <Caption>No exact match. Choose a class member:</Caption> : null}
          {suggestions.map((m) => (
            <Pressable key={m.user_id} onPress={() => selectMention(m)} style={styles.mentionRow}>
              <Avatar name={m.full_name} size={24} />
              <Text style={styles.mentionText}>{m.full_name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={styles.composer}>
        <TextInput
          accessibilityLabel="Write a message"
          value={text}
          onChangeText={updateText}
          onFocus={() => {
            // Tapping the box moves it up above the keyboard, with the newest messages right above it.
            atBottom.current = true;
            toBottom();
            revealInput();
          }}
          placeholder={kind === 'activity' ? 'Write in the activity chat…' : 'Write a message… (@ to mention)'}
          placeholderTextColor={colors.muted}
          multiline
          maxLength={2000}
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={() => void send()}
          editable={!sending && !!supabase}
          style={styles.input}
        />
        <Pressable
          accessibilityLabel="Send message"
          accessibilityRole="button"
          disabled={!text.trim() || sending || !supabase}
          onPress={() => void send()}
          style={({ pressed }) => [styles.sendButton, (!text.trim() || sending || !supabase) && { opacity: 0.45 }, pressed && { opacity: 0.8 }]}>
          {sending ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Ionicons name="send" size={18} color={colors.onPrimary} />}
        </Pressable>
      </View>

      <Modal visible={!!menu} transparent animationType="fade" onRequestClose={() => setMenu(null)}>
        <Pressable style={styles.backdrop} onPress={() => setMenu(null)} accessibilityLabel="Close">
          {menu ? (
            <View style={styles.menu}>
              <View style={styles.reactBar}>
                {REACTIONS.map((e) => {
                  const on = menu.reactions?.some((r) => r.user_id === userId && r.emoji === e);
                  return (
                    <Pressable key={e} onPress={() => void react(menu, e)} style={[styles.reactBtn, on && styles.reactOn]} accessibilityRole="button" accessibilityLabel={`React ${e}`}>
                      <Text style={styles.reactEmoji}>{e}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.menuPreview} numberOfLines={3}>
                {menu.author_id === userId ? 'You' : menu.author_name}: {menu.message}
              </Text>
              {canDelete(menu) ? (
                <Pressable onPress={() => remove(menu)} style={styles.menuRow} accessibilityRole="button">
                  <Ionicons name="trash-outline" size={20} color={colors.danger} />
                  <Text style={[styles.menuText, { color: colors.danger }]}>{menu.author_id === userId ? 'Delete for everyone' : 'Delete (as instructor)'}</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={() => setMenu(null)} style={styles.menuRow} accessibilityRole="button">
                <Ionicons name="close" size={20} color={colors.textSoft} />
                <Text style={styles.menuText}>Cancel</Text>
              </Pressable>
            </View>
          ) : null}
        </Pressable>
      </Modal>
      <ReactionsSheet reactors={who} onClose={() => setWho(null)} />
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    container: { gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.line },
    heading: { flexDirection: 'row', alignItems: 'center', gap: 7 },
    headingText: { color: colors.primary, fontSize: 13, fontWeight: '800', flex: 1 },
    count: { color: colors.textSoft, fontSize: 12, fontWeight: '700' },
    day: { alignSelf: 'center', fontSize: 11.5, fontWeight: '700', color: colors.textSoft, marginVertical: 6 },
    row: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginVertical: 1 },
    rowOwn: { justifyContent: 'flex-end' },
    author: { fontSize: 11.5, fontWeight: '700', color: colors.textSoft, marginLeft: 10, marginBottom: 2 },
    bubble: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 18, gap: 2 },
    mine: { backgroundColor: colors.primary, borderBottomRightRadius: 6 },
    theirs: { backgroundColor: colors.background, borderBottomLeftRadius: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    body: { fontSize: 14.5, lineHeight: 20, color: colors.text },
    time: { fontSize: 10.5, color: colors.textSoft, alignSelf: 'flex-end' },
    deleted: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.line },
    deletedText: { fontSize: 13.5, fontStyle: 'italic', color: colors.textSoft },
    reactions: { marginTop: -6, marginHorizontal: 8, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    reactionsText: { fontSize: 12.5 },
    mentions: { gap: 2, padding: 6, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, backgroundColor: colors.card },
    mentionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6 },
    mentionText: { color: colors.text, fontSize: 13.5, fontWeight: '700' },
    composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: 4 },
    input: { flex: 1, minHeight: 40, maxHeight: 110, paddingHorizontal: 14, paddingTop: 9, paddingBottom: 9, borderWidth: 1.5, borderColor: colors.line, borderRadius: 20, color: colors.text, fontSize: 14.5, backgroundColor: colors.background, textAlignVertical: 'top' },
    sendButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, borderRadius: 20 },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', padding: 24 },
    menu: { backgroundColor: colors.card, borderRadius: 20, padding: 12, gap: 6, width: '100%', maxWidth: 420, alignSelf: 'center' },
    reactBar: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: colors.background, borderRadius: 999, padding: 6 },
    reactBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    reactOn: { backgroundColor: colors.primarySoft },
    reactEmoji: { fontSize: 26 },
    menuPreview: { fontSize: 14, color: colors.textSoft, paddingHorizontal: 6, paddingVertical: 4 },
    menuRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 8 },
    menuText: { fontSize: 15.5, fontWeight: '700', color: colors.text },
  }),
);
