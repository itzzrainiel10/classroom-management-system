import Ionicons from '@expo/vector-icons/Ionicons';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, Image, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useKeyboardState, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { activeAgo, isOnline, useContactsPresence } from '@/lib/presence';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { MenuSheet } from '@/components/menu-sheet';
import { ReactionsSheet, type Reactor } from '@/components/reactions-sheet';
import { Caption, Empty, Loading } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { useRemote } from '@/hooks/use-remote';
import { useAuth } from '@/lib/auth';
import {
  deleteConversation,
  deleteMessage,
  fetchContacts,
  fetchConversations,
  roleLabel,
  fetchReactions,
  reactMessage,
  REACTIONS,
  fetchMessages,
  fileProblem,
  fileUrl,
  fmtSizeShort,
  joinConversation,
  markRead,
  MAX_MESSAGE,
  newClientId,
  PAGE,
  sendMessageNow,
  sendMessageOp,
  setArchived,
  shortTime,
  uploadMessageFile,
  type Message,
  type Conversation,
  type MessageFile,
  type Reaction,
} from '@/lib/messages';
import { cacheGet, cacheSet } from '@/lib/offline';
import { setOpenConversation } from '@/lib/push-token';
import { useOutbox } from '@/lib/outbox';
import { CONTENT_MAX, useLayout } from '@/lib/responsive';

type Picked = { uri: string; name: string; size?: number | null; mimeType?: string | null };

/** Newest first; a message re-sent with the same client id replaces its placeholder. */
function upsert(list: Message[], m: Message): Message[] {
  const i = list.findIndex((x) => x.id === m.id || (!!m.client_id && x.client_id === m.client_id));
  const next = [...list];
  if (i >= 0) next[i] = m;
  else next.push(m);
  return next.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
};

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId, role } = useAuth();
  const me = userId ?? '';
  const { save } = useOutbox();
  const convs = useRemote('conversations', fetchConversations);
  // A conversation you deleted is hidden from the list until a new message arrives: when you open it
  // again, the other person's name, role and classes come from your contacts instead.
  const contacts = useRemote('message-contacts', fetchContacts);
  const listed = convs.data?.find((c) => c.id === id);
  const contact = listed ? undefined : contacts.data?.find((c) => c.conversation_id === id);
  const conv: Conversation | undefined =
    listed ??
    (contact
      ? {
          id,
          other_id: contact.user_id,
          other_name: contact.full_name,
          kind: contact.role === 'classmate' ? 'classmates' : 'instructor',
          other_role: contact.role === 'instructor' ? 'instructor' : 'student',
          other_email: contact.email,
          other_student_number: contact.student_number,
          other_section: contact.section_name,
          class_label: contact.classes[0] ? [contact.classes[0].code, contact.classes[0].section].filter(Boolean).join(' · ') : '',
          classes: contact.classes,
          last_message_at: null,
          last_message_preview: '',
          last_sender_id: null,
          unread: 0,
          archived: false,
          other_last_read_at: null,
          can_send: true,
          created_at: new Date().toISOString(),
        }
      : undefined);
  const insets = useSafeAreaInsets();
  // How far the keyboard reaches up from the bottom of the screen (0 when closed). Read from the
  // keyboard itself on every phone, including the navigation buttons under it and later changes in
  // its height (suggestions, emoji), so the typing box always sits right on top of it.
  const kb = useKeyboardState((s) => (s.isVisible ? s.height : 0));
  // Space under the typing box that grows and shrinks frame by frame with the keyboard (on the UI
  // thread), so the box glides up and down with it instead of jumping after it opens or closes.
  // kbAnim is negative while the keyboard is open (it is meant for translateY). The box already keeps
  // insets.bottom of space for the phone's own buttons, which the keyboard covers, so that is taken off.
  const { height: kbAnim } = useReanimatedKeyboardAnimation();
  const bottomInset = insets.bottom;
  const kbSpace = useAnimatedStyle(() => ({ height: Math.max(0, -kbAnim.value - bottomInset) }));
  // Oldest at the top, newest at the bottom right above the typing box. The list stays on the newest
  // message (when it changes size, a message arrives or you send one) unless you scrolled up to read.
  const listRef = useRef<FlatList<Message>>(null);
  const atBottom = useRef(true);
  const stick = useCallback(() => {
    if (atBottom.current) listRef.current?.scrollToEnd({ animated: false });
  }, []);
  const toNewest = useCallback(() => {
    atBottom.current = true;
    requestAnimationFrame(stick);
    setTimeout(stick, 250);
  }, [stick]);
  useEffect(() => {
    toNewest();
  }, [kb, toNewest]);
  // On tablets / the web the conversation stays a centred column.
  const { width } = useLayout();
  const side = Math.max(0, (width - CONTENT_MAX) / 2);

  const [messages, setMessages] = useState<Message[] | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<Picked[]>([]);
  const [sending, setSending] = useState(false);
  const [otherRead, setOtherRead] = useState<string | null>(null);
  const [online, setOnline] = useState(false);
  // Online when they have the app (or the website) open anywhere, not only this chat; otherwise
  // when they were last active.
  const presence = useContactsPresence();
  const lastSeen = conv?.other_id ? presence.get(conv.other_id) ?? null : null;
  const isOnlineNow = online || isOnline(lastSeen);
  const [typing, setTyping] = useState(false);
  /** message id → user id → emoji */
  const [reactions, setReactions] = useState<Record<string, Record<string, string>>>({});
  /** The message whose reaction / delete menu is open (long press). */
  const [menu, setMenu] = useState<Message | null>(null);
  const [dots, setDots] = useState(false);
  /** The 📎 menu: photo library, camera or file. */
  const [attachMenu, setAttachMenu] = useState(false);
  /** "Who reacted" to a message (tap its reactions). */
  const [who, setWho] = useState<Reactor[] | null>(null);
  const applyReaction = useCallback((r: Reaction) => {
    setReactions((cur) => {
      const forMsg = { ...(cur[r.message_id] ?? {}) };
      if (r.emoji) forMsg[r.user_id] = r.emoji;
      else delete forMsg[r.user_id];
      return { ...cur, [r.message_id]: forMsg };
    });
  }, []);
  const live = useRef<ReturnType<typeof joinConversation> | null>(null);
  const focused = useRef(false);
  const cacheKey = `dm:${id}`;
  const pendingKey = `dm-pending:${id}`;

  useEffect(() => {
    if (conv?.other_last_read_at) setOtherRead((r) => (r && r > conv.other_last_read_at! ? r : conv.other_last_read_at));
  }, [conv?.other_last_read_at]);

  /** Latest page from the server, merged with messages still waiting to be sent from this phone. */
  const loadLatest = useCallback(async () => {
    try {
      const [fresh, rx] = await Promise.all([fetchMessages(id), fetchReactions(id).catch(() => [] as Reaction[])]);
      const map: Record<string, Record<string, string>> = {};
      for (const r of rx) if (r.emoji) (map[r.message_id] ??= {})[r.user_id] = r.emoji;
      setReactions(map);
      const pending = ((await cacheGet<Message[]>(pendingKey))?.value ?? []).filter((p) => !fresh.some((f) => f.client_id && f.client_id === p.client_id));
      await cacheSet(pendingKey, pending);
      await cacheSet(cacheKey, fresh);
      setMessages((cur) => {
        // Keep older pages already loaded; replace the newest page.
        const older = (cur ?? []).filter((m) => !m._status && fresh.length && m.created_at < fresh[fresh.length - 1].created_at);
        let next = [...fresh, ...older];
        for (const p of [...pending, ...(cur ?? []).filter((m) => m._status === 'sending' || m._status === 'failed')]) next = upsert(next, p);
        return next;
      });
      setHasMore(fresh.length >= PAGE);
      setError(null);
    } catch (e) {
      const cached = (await cacheGet<Message[]>(cacheKey))?.value;
      const pending = (await cacheGet<Message[]>(pendingKey))?.value ?? [];
      if (cached) setMessages((cur) => cur ?? [...pending, ...cached]);
      else setError(e instanceof Error ? e.message : 'Could not load the messages.');
    }
  }, [id, cacheKey, pendingKey]);

  useEffect(() => {
    void loadLatest();
  }, [loadLatest]);

  const markSeen = useCallback(() => {
    if (focused.current && AppState.currentState === 'active') void markRead(id).catch(() => {});
  }, [id]);

  // Live: new messages, read status, typing / online. Reconnects by itself; on reconnect we re-fetch.
  useEffect(() => {
    if (!me) return;
    const ch = joinConversation(id, me, {
      message: (m) => {
        setMessages((cur) => upsert(cur ?? [], m));
        void cacheGet<Message[]>(pendingKey).then((c) => cacheSet(pendingKey, (c?.value ?? []).filter((p) => p.client_id !== m.client_id)));
        if (m.sender_id !== me) markSeen();
      },
      reaction: applyReaction,
      read: (uid, at) => {
        if (uid !== me) setOtherRead((r) => (r && r > at ? r : at));
      },
      presence: (on, t) => {
        setOnline(on);
        setTyping(t);
      },
      reconnected: () => void loadLatest(),
    });
    live.current = ch;
    return () => {
      ch.leave();
      live.current = null;
    };
  }, [id, me, loadLatest, markSeen, pendingKey, applyReaction]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      setOpenConversation(id);
      markSeen();
      return () => {
        focused.current = false;
        setOpenConversation(null);
      };
    }, [markSeen, id]),
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        void loadLatest();
        markSeen();
      }
    });
    return () => sub.remove();
  }, [loadLatest, markSeen]);

  const loadOlder = async () => {
    if (!messages?.length || !hasMore || loadingOlder) return;
    const oldest = [...messages].reverse().find((m) => !m._status);
    if (!oldest) return;
    setLoadingOlder(true);
    try {
      const older = await fetchMessages(id, oldest.created_at);
      setMessages((cur) => older.reduce(upsert, cur ?? []));
      setHasMore(older.length >= PAGE);
    } catch {
      /* try again on the next scroll */
    } finally {
      setLoadingOlder(false);
    }
  };

  /** Opens a picker once the 📎 menu has finished closing (iPhone can't show both at once). */
  const afterMenu = (open: () => Promise<void>) => setTimeout(() => void open(), 450);

  /** Adds picked photos / files to the message (up to 5), skipping any that can't be sent. */
  const addFiles = (picked: Picked[]) => {
    const next = [...files];
    for (const f of picked) {
      const problem = fileProblem(f);
      if (problem) {
        Alert.alert('Can’t attach this file', problem);
        continue;
      }
      next.push(f);
    }
    setFiles(next.slice(0, 5));
    if (next.length > 5) Alert.alert('Up to 5 files', 'You can attach up to 5 files per message.');
  };

  /** Photos (JPG, PNG, HEIC…) from the gallery or camera. iPhone photos are saved as JPG so they open everywhere. */
  const pickPhotos = async (camera: boolean) => {
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(camera ? 'Camera not allowed' : 'Photos not allowed', 'Allow access in your phone Settings to send photos.');
      return;
    }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8, allowsMultipleSelection: !camera, selectionLimit: Math.max(1, 5 - files.length) };
    const res = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (res.canceled) return;
    addFiles(
      res.assets.map((a, i) => {
        const ext = (a.mimeType?.split('/')[1] ?? a.uri.split('.').pop() ?? 'jpg').replace('jpeg', 'jpg').toLowerCase();
        return { uri: a.uri, name: a.fileName || `photo-${Date.now()}-${i + 1}.${ext}`, size: a.fileSize, mimeType: a.mimeType };
      }),
    );
  };

  /** Any file: PDF, Word, Excel, PowerPoint, text, or a photo saved in Files. */
  const pickFiles = async () => {
    const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true, type: ['image/*', 'application/pdf', '*/*'] });
    if (res.canceled) return;
    addFiles(res.assets.map((a) => ({ uri: a.uri, name: a.name, size: a.size, mimeType: a.mimeType })));
  };

  /** Sends (or re-sends) one message; queued when offline, marked failed when the server refuses. */
  const deliver = async (m: Message) => {
    setMessages((cur) => upsert(cur ?? [], { ...m, _status: 'sending' }));
    try {
      const saved = await sendMessageNow(id, m.body, m.attachments, m.client_id!);
      if (saved) {
        setMessages((cur) => upsert(cur ?? [], saved));
        return;
      }
      const o = sendMessageOp(id, m.body, m.attachments, m.client_id!, conv?.other_name ?? 'your contact');
      await save(o.op, o.label);
      const queued = { ...m, _status: 'queued' as const };
      setMessages((cur) => upsert(cur ?? [], queued));
      const p = (await cacheGet<Message[]>(pendingKey))?.value ?? [];
      await cacheSet(pendingKey, upsert(p, queued));
    } catch (e) {
      setMessages((cur) => upsert(cur ?? [], { ...m, _status: 'failed' }));
      Alert.alert('Message not sent', e instanceof Error ? e.message : 'Please try again.');
    }
  };

  const send = async () => {
    const body = text.trim();
    if ((!body && !files.length) || sending) return;
    if (body.length > MAX_MESSAGE) return Alert.alert('Too long', `Messages can be up to ${MAX_MESSAGE} characters.`);
    setSending(true);
    try {
      // Files go up first (needs internet); then the message (queued if the connection drops).
      const attachments: MessageFile[] = [];
      for (const f of files) attachments.push(await uploadMessageFile(id, f));
      const clientId = newClientId();
      setText('');
      setFiles([]);
      toNewest(); // jump to your new message
      await deliver({ id: clientId, client_id: clientId, conversation_id: id, sender_id: me, body, attachments, created_at: new Date().toISOString() });
    } catch (e) {
      Alert.alert('Attachment not sent', `${e instanceof Error ? e.message : String(e)} Attachments need an internet connection.`);
    } finally {
      setSending(false);
    }
  };

  /** Like Messenger: one reaction per person; tapping the same one again removes it. */
  const react = async (m: Message, emoji: string) => {
    setMenu(null);
    const prev = reactions[m.id]?.[me] ?? null;
    const next = prev === emoji ? null : emoji;
    applyReaction({ message_id: m.id, user_id: me, emoji: next });
    try {
      await reactMessage(m.id, next);
    } catch (e) {
      applyReaction({ message_id: m.id, user_id: me, emoji: prev });
      Alert.alert('Reaction not saved', e instanceof Error ? e.message : 'Check your connection and try again.');
    }
  };

  const remove = (m: Message) => {
    setMenu(null);
    Alert.alert('Delete this message?', 'It will be removed for both of you.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const gone = await deleteMessage(m.id);
            setMessages((cur) => upsert(cur ?? [], gone));
          } catch (e) {
            Alert.alert('Could not delete', e instanceof Error ? e.message : 'Check your connection and try again.');
          }
        },
      },
    ]);
  };

  const showInfo = () => {
    if (!conv) return;
    const lines = [
      roleLabel(conv),
      conv.other_email,
      conv.other_role === 'student' && conv.other_student_number ? `Student no. ${conv.other_student_number}` : '',
      conv.other_role === 'student' && conv.other_section ? `Section ${conv.other_section}` : '',
      conv.classes.length ? `\nClasses together:\n${conv.classes.map((c) => `• ${c.code} · ${c.title}${c.section ? ` (${c.section})` : ''}`).join('\n')}` : '\nNo active class together.',
    ].filter(Boolean);
    Alert.alert(conv.other_name, lines.join('\n'), [{ text: 'Close', style: 'cancel' }]);
  };

  const archive = async () => {
    if (!conv) return;
    try {
      await setArchived(conv.id, !conv.archived);
      convs.refresh();
      if (!conv.archived) router.back();
    } catch (e) {
      Alert.alert('Could not change it', e instanceof Error ? e.message : 'Try again.');
    }
  };

  const removeConversation = () =>
    Alert.alert(`Delete the conversation with ${conv?.other_name ?? 'them'}?`, 'It is removed for you only. They keep their copy, and new messages will appear here again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteConversation(id);
            convs.refresh();
            router.back();
          } catch (e) {
            Alert.alert('Could not delete', e instanceof Error ? e.message : 'Check your connection and try again.');
          }
        },
      },
    ]);

  const ordered = useMemo(() => (messages ? [...messages].reverse() : []), [messages]);
  const lastMine = useMemo(() => messages?.find((m) => m.sender_id === me && !m._status), [messages, me]);
  const canSend = conv ? conv.can_send : true;

  const header = (
    <Stack.Screen
      options={{
        headerTitle: () => (
          <Pressable onPress={showInfo} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: Math.min(width - 130, 420) }} accessibilityRole="button" accessibilityLabel="Contact details">
            <Avatar name={conv?.other_name ?? '?'} size={34} online={isOnlineNow} />
            <View style={{ flexShrink: 1 }}>
              <Text style={styles.headName} numberOfLines={1}>
                {conv?.other_name ?? ''}
              </Text>
              <Text style={[styles.headSub, isOnlineNow && !typing && { color: '#16A34A', fontWeight: '700' }]} numberOfLines={1}>
                {typing
                  ? 'typing…'
                  : isOnlineNow
                    ? 'Online'
                    : lastSeen
                      ? activeAgo(lastSeen)
                      : conv
                        ? `${roleLabel(conv)}${conv.class_label ? ` · ${conv.class_label}` : ''}`
                        : ''}
              </Text>
            </View>
          </Pressable>
        ),
        headerRight: () => (
          <Pressable onPress={() => setDots(true)} hitSlop={10} accessibilityLabel="More: details, archive or delete">
            <Ionicons name="ellipsis-vertical" size={22} color={colors.primary} />
          </Pressable>
        ),
      }}
    />
  );

  if (error && !messages) {
    return (
      <View style={{ flex: 1, padding: 20 }}>
        {header}
        <Empty icon="cloud-offline-outline" title="Couldn’t load the messages" body={error} />
      </View>
    );
  }
  if (!messages) return <Loading />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {header}
      <FlatList
        ref={listRef}
        automaticallyAdjustContentInsets={false}
        automaticallyAdjustKeyboardInsets={false}
        contentInsetAdjustmentBehavior="never"
        data={ordered}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          atBottom.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 60;
        }}
        scrollEventThrottle={32}
        onContentSizeChange={stick}
        onLayout={stick}
        // Older messages load when you scroll to the top; what you are reading stays in place.
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        keyExtractor={(m) => m.client_id ?? m.id}
        // Few messages (or none yet) sit at the bottom, right above the typing box, like Messenger.
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', padding: 14, paddingHorizontal: 14 + side, gap: 4 }}
        onStartReached={loadOlder}
        onStartReachedThreshold={0.3}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={loadingOlder ? <ActivityIndicator color={colors.primary} style={{ margin: 12 }} /> : undefined}
        ListEmptyComponent={
          <View style={{ padding: 30, alignItems: 'center', gap: 6 }}>
            <Ionicons name="chatbubbles-outline" size={34} color={colors.muted} />
            <Caption style={{ textAlign: 'center' }}>Say hello to {conv?.other_name ?? 'them'}. Only the two of you can see this conversation.</Caption>
          </View>
        }
        renderItem={({ item, index }) => {
          const older = ordered[index - 1];
          const newDay = !older || new Date(older.created_at).toDateString() !== new Date(item.created_at).toDateString();
          return (
            <View>
              {newDay ? <Text style={styles.day}>{dayLabel(item.created_at)}</Text> : null}
              <Bubble
                m={item}
                mine={item.sender_id === me}
                receipt={item.id === lastMine?.id ? (otherRead && otherRead >= item.created_at ? 'Seen' : 'Sent') : null}
                onRetry={() => void deliver(item)}
                reactions={reactions[item.id]}
                onLongPress={() => setMenu(item)}
                onShowReactions={() =>
                  setWho(
                    Object.entries(reactions[item.id] ?? {}).map(([uid, emoji]) => ({
                      userId: uid,
                      emoji,
                      mine: uid === me,
                      name: uid === me ? 'You' : conv?.other_name ?? 'Them',
                    })),
                  )
                }
              />
            </View>
          );
        }}
      />
      <ReactionsSheet reactors={who} onClose={() => setWho(null)} />
      <MenuSheet
        visible={attachMenu}
        title="Send a photo or file"
        onClose={() => setAttachMenu(false)}
        items={[
          { label: 'Photo library', icon: 'images-outline', onPress: () => afterMenu(() => pickPhotos(false)) },
          { label: 'Take a photo', icon: 'camera-outline', onPress: () => afterMenu(() => pickPhotos(true)) },
          { label: 'File (PDF, Word, Excel…)', icon: 'document-attach-outline', onPress: () => afterMenu(pickFiles) },
        ]}
      />
      <MenuSheet
        visible={dots}
        title={conv?.other_name}
        onClose={() => setDots(false)}
        items={[
          { label: 'Details', icon: 'information-circle-outline', onPress: showInfo },
          { label: conv?.archived ? 'Unarchive' : 'Archive', icon: conv?.archived ? 'arrow-undo-outline' : 'archive-outline', onPress: () => void archive() },
          { label: 'Delete conversation', icon: 'trash-outline', danger: true, onPress: removeConversation },
        ]}
      />
      <Modal visible={!!menu} transparent animationType="fade" onRequestClose={() => setMenu(null)}>
        <Pressable style={styles.backdrop} onPress={() => setMenu(null)} accessibilityLabel="Close">
          {menu ? (
            <View style={styles.menu}>
              <View style={styles.reactBar}>
                {REACTIONS.map((e) => {
                  const mineNow = reactions[menu.id]?.[me] === e;
                  return (
                    <Pressable
                      key={e}
                      onPress={() => void react(menu, e)}
                      style={[styles.reactBtn, mineNow && styles.reactOn]}
                      accessibilityRole="button"
                      accessibilityLabel={`React ${e}${mineNow ? ' (remove)' : ''}`}>
                      <Text style={styles.reactEmoji}>{e}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {menu.body ? (
                <Text style={styles.menuPreview} numberOfLines={3}>
                  {menu.body}
                </Text>
              ) : null}
              {menu.sender_id === me ? (
                <Pressable onPress={() => remove(menu)} style={styles.menuRow} accessibilityRole="button">
                  <Ionicons name="trash-outline" size={20} color={colors.danger} />
                  <Text style={[styles.menuText, { color: colors.danger }]}>Delete for everyone</Text>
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
      {typing ? <Text style={[styles.typing, { paddingHorizontal: 18 + side }]}>{conv?.other_name?.split(/[ ,]/)[0] ?? 'They'} is typing…</Text> : null}

      {canSend ? (
        <View style={[styles.composer, { paddingHorizontal: 12 + side, paddingBottom: insets.bottom + 8 }]}>
          {files.length ? (
            <View style={styles.files}>
              {files.map((f, i) => (
                <View key={`${f.uri}-${i}`} style={styles.fileChip}>
                  <Ionicons name={(f.mimeType ?? '').startsWith('image/') ? 'image-outline' : 'document-outline'} size={14} color={colors.primary} />
                  <Text style={styles.fileName} numberOfLines={1}>
                    {f.name}
                  </Text>
                  <Pressable onPress={() => setFiles(files.filter((_, j) => j !== i))} hitSlop={8} accessibilityLabel={`Remove ${f.name}`}>
                    <Ionicons name="close" size={14} color={colors.muted} />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
          <View style={styles.inputRow}>
            <Pressable onPress={() => setAttachMenu(true)} hitSlop={8} accessibilityLabel="Attach a photo or file" disabled={sending}>
              <Ionicons name="attach" size={24} color={colors.primary} />
            </Pressable>
            <TextInput
              value={text}
              onChangeText={(t) => {
                setText(t);
                if (t) live.current?.typing();
              }}
              placeholder="Write a message…"
              placeholderTextColor={colors.muted}
              multiline
              maxLength={MAX_MESSAGE}
              returnKeyType="send"
              submitBehavior="submit"
              onSubmitEditing={() => void send()}
              onFocus={toNewest}
              style={styles.input}
              accessibilityLabel="Message"
            />
            <Pressable
              onPress={send}
              disabled={sending || (!text.trim() && !files.length)}
              accessibilityRole="button"
              accessibilityLabel="Send"
              style={[styles.sendBtn, (sending || (!text.trim() && !files.length)) && { opacity: 0.45 }]}>
              {sending ? <ActivityIndicator color={colors.onPrimary} /> : <Ionicons name="send" size={18} color={colors.onPrimary} />}
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={[styles.closed, { paddingHorizontal: 12 + side, paddingBottom: insets.bottom + 12 }]}>
          <Caption style={{ textAlign: 'center' }}>You no longer share an active class, so new messages can’t be sent. The conversation stays here.</Caption>
        </View>
      )}
      {/* Grows with the keyboard so the typing box rides right on top of it. */}
      <Animated.View style={[{ backgroundColor: colors.card }, kbSpace]} />
    </View>
  );
}

function Bubble({
  m,
  mine,
  receipt,
  onRetry,
  reactions,
  onLongPress,
  onShowReactions,
}: {
  m: Message;
  mine: boolean;
  receipt: 'Seen' | 'Sent' | null;
  onRetry: () => void;
  reactions?: Record<string, string>;
  onLongPress: () => void;
  onShowReactions: () => void;
}) {
  if (m.deleted_at) {
    return (
      <View style={{ alignItems: mine ? 'flex-end' : 'flex-start', marginVertical: 2 }}>
        <View style={[styles.bubble, styles.deleted]}>
          <Text style={styles.deletedText}>{mine ? 'You deleted a message' : 'Message deleted'}</Text>
        </View>
      </View>
    );
  }
  const counts = Object.values(reactions ?? {}).reduce<Record<string, number>>((acc, e) => ({ ...acc, [e]: (acc[e] ?? 0) + 1 }), {});
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const status = m._status === 'sending' ? 'Sending…' : m._status === 'queued' ? 'Waiting for internet' : m._status === 'failed' ? 'Not sent · tap to retry' : null;
  return (
    <View style={{ alignItems: mine ? 'flex-end' : 'flex-start', marginVertical: 2 }}>
      <Pressable
        onPress={m._status === 'failed' ? onRetry : undefined}
        onLongPress={m._status ? undefined : onLongPress}
        delayLongPress={300}
        accessibilityHint="Long press to react or delete"
        style={[styles.bubble, mine ? styles.mine : styles.theirs, m._status === 'failed' && { borderColor: colors.danger, borderWidth: 1.5 }]}>
        {m.attachments.map((f) => (
          <FileView key={f.path} f={f} mine={mine} />
        ))}
        {m.body ? <Text style={[styles.body, mine && { color: colors.onPrimary }]}>{m.body}</Text> : null}
        <Text style={[styles.time, mine && { color: colors.onPrimarySoft }]}>{shortTime(m.created_at)}</Text>
      </Pressable>
      {total ? (
        <Pressable
          onPress={onShowReactions}
          hitSlop={8}
          style={[styles.reactions, mine ? { marginRight: 8 } : { marginLeft: 8 }]}
          accessibilityRole="button"
          accessibilityLabel={`Reactions: ${Object.entries(counts).map(([e, n]) => `${e} ${n}`).join(', ')}. Show who reacted`}>
          <Text style={styles.reactionsText}>
            {Object.keys(counts).join('')}
            {total > 1 ? ` ${total}` : ''}
          </Text>
        </Pressable>
      ) : null}
      {status ? <Caption style={m._status === 'failed' ? { color: colors.danger } : undefined}>{status}</Caption> : receipt ? <Caption>{receipt}</Caption> : null}
    </View>
  );
}

/** A photo shows inline; other files as a chip. Both open from a private, short-lived link. */
function FileView({ f, mine }: { f: MessageFile; mine: boolean }) {
  const image = f.type.startsWith('image/');
  // Photos shrink on small phones so the bubble never runs off the screen.
  const { width } = useLayout();
  const size = Math.min(210, Math.round(width * 0.58));
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!image) return;
    let alive = true;
    fileUrl(f)
      .then((u) => alive && setUrl(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [f, image]);
  const open = async () => {
    try {
      await WebBrowser.openBrowserAsync(url ?? (await fileUrl(f)));
    } catch (e) {
      Alert.alert('Can’t open the file', e instanceof Error ? e.message : 'Try again.');
    }
  };
  if (image) {
    return (
      <Pressable onPress={open} accessibilityRole="imagebutton" accessibilityLabel={f.name}>
        {url ? <Image source={{ uri: url }} style={[styles.image, { width: size, height: size }]} resizeMode="cover" /> : <View style={[styles.image, { width: size, height: size, alignItems: 'center', justifyContent: 'center' }]}><ActivityIndicator color={colors.primary} /></View>}
      </Pressable>
    );
  }
  return (
    <Pressable onPress={open} style={[styles.doc, mine && { backgroundColor: 'rgba(255,255,255,0.15)' }]} accessibilityRole="button" accessibilityLabel={`Open ${f.name}`}>
      <Ionicons name="document-text-outline" size={18} color={mine ? colors.onPrimary : colors.primary} />
      <View style={{ flexShrink: 1 }}>
        <Text style={[styles.docName, mine && { color: colors.onPrimary }]} numberOfLines={1}>
          {f.name}
        </Text>
        <Text style={[styles.time, mine && { color: colors.onPrimarySoft }]}>{fmtSizeShort(f.size)}</Text>
      </View>
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    headName: { fontSize: 16, fontWeight: '800', color: colors.text },
    headSub: { fontSize: 12, color: colors.textSoft },
    day: { alignSelf: 'center', fontSize: 12, fontWeight: '700', color: colors.textSoft, marginVertical: 10 },
    bubble: { maxWidth: '82%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, gap: 6 },
    mine: { backgroundColor: colors.primary, borderBottomRightRadius: 6 },
    theirs: { backgroundColor: colors.card, borderBottomLeftRadius: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    body: { fontSize: 15.5, lineHeight: 21, color: colors.text },
    time: { fontSize: 11, color: colors.textSoft, alignSelf: 'flex-end' },
    typing: { paddingHorizontal: 18, paddingBottom: 4, fontSize: 12.5, color: colors.textSoft, fontStyle: 'italic' },
    composer: { paddingHorizontal: 12, paddingTop: 8, backgroundColor: colors.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, gap: 8 },
    inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
    input: { flex: 1, maxHeight: 120, minHeight: 40, borderRadius: 20, borderWidth: 1.5, borderColor: colors.line, paddingHorizontal: 14, paddingTop: 9, paddingBottom: 9, fontSize: 15.5, color: colors.text, backgroundColor: colors.background },
    sendBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    files: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    fileChip: { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '48%', paddingHorizontal: 8, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: colors.primarySoft },
    fileName: { flexShrink: 1, fontSize: 12.5, color: colors.text, fontWeight: '600' },
    closed: { padding: 12, backgroundColor: colors.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    image: { width: 210, height: 210, borderRadius: 12, backgroundColor: colors.primarySoft },
    doc: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 10, backgroundColor: colors.primarySoft },
    docName: { fontSize: 13.5, fontWeight: '700', color: colors.text },
    deleted: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.line },
    deletedText: { fontSize: 14, fontStyle: 'italic', color: colors.textSoft },
    reactions: { marginTop: -8, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    reactionsText: { fontSize: 13 },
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
