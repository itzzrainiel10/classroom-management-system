// Private messages (student ↔ instructor). Same server functions and tables as the mobile app, so the
// website and the phones show the same conversations, read status and notifications, live.
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';

import { supabase } from './supabase';

export type ClassBrief = { class_id: string; code: string; title: string; section: string };
export type Conversation = {
  id: string;
  /** 'classmates' = two students of the same class. */
  kind?: 'instructor' | 'classmates';
  other_id: string;
  other_name: string;
  other_role: 'student' | 'instructor';
  other_email: string;
  other_student_number: string;
  other_section: string;
  class_label: string;
  classes: ClassBrief[];
  last_message_at: string | null;
  last_message_preview: string;
  last_sender_id: string | null;
  unread: number;
  archived: boolean;
  other_last_read_at: string | null;
  can_send: boolean;
  created_at: string;
};
export type Contact = {
  user_id: string;
  full_name: string;
  role: 'student' | 'instructor' | 'classmate';
  email: string;
  student_number: string;
  section_name: string;
  classes: ClassBrief[];
  conversation_id: string | null;
};
export type MessageFile = { path: string; name: string; size: number; type: string };
export type Message = {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  attachments: MessageFile[];
  client_id: string | null;
  created_at: string;
  /** Unsent by the sender: shown as "Message deleted". */
  deleted_at?: string | null;
  _status?: 'sending' | 'failed';
};

export const MAX_MESSAGE = 4000;
export const MAX_FILE_MB = 10;
export const PAGE = 40;
export const ATTACH_ACCEPT = 'image/*,.pdf,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx';

const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

export const fetchConversations = async () => (must(await supabase.rpc('my_conversations')) as Conversation[]) ?? [];
export const fetchContacts = async () => (must(await supabase.rpc('message_contacts')) as Contact[]) ?? [];
export async function fetchUnreadCount() {
  const { data, error } = await supabase.rpc('my_unread_message_count');
  return error ? 0 : ((data as number) ?? 0);
}
export const startConversation = async (other: string, classId?: string | null) =>
  must(await supabase.rpc('start_conversation', { _other: other, _class_id: classId ?? null })) as string;
export const startConversationWithStudent = async (classId: string, email: string) =>
  must(await supabase.rpc('start_conversation_with_student', { _class_id: classId, _email: email })) as string;

export async function fetchMessages(conversationId: string, before?: string): Promise<Message[]> {
  let q = supabase.from('messages').select('*').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(PAGE);
  if (before) q = q.lt('created_at', before);
  return must(await q) as Message[];
}

/** Sends a message; the client id makes a retry after a dropped connection safe (stored once). */
export async function sendMessage(conversationId: string, body: string, attachments: MessageFile[], clientId: string): Promise<Message> {
  return must(await supabase.rpc('send_message', { _conversation: conversationId, _body: body, _attachments: attachments, _client_id: clientId })) as Message;
}
export const markRead = async (conversationId: string) => {
  await supabase.rpc('mark_conversation_read', { _conversation: conversationId });
};
export const setArchived = async (conversationId: string, archived: boolean) => {
  must(await supabase.rpc('set_conversation_archived', { _conversation: conversationId, _archived: archived }));
};
export async function searchMessages(q: string): Promise<{ conversation_id: string; message_id: string; body: string; created_at: string; sender_id: string }[]> {
  if (q.trim().length < 2) return [];
  return (must(await supabase.rpc('search_messages', { _q: q })) as never[]) ?? [];
}

/* ---------- Reactions and deleting ---------- */

export const REACTIONS = ['❤️', '😆', '😮', '😢', '😡', '👍'] as const;
export type Reaction = { message_id: string; user_id: string; emoji: string | null };

export async function fetchReactions(conversationId: string): Promise<Reaction[]> {
  const { data, error } = await supabase.from('message_reactions').select('message_id, user_id, emoji').eq('conversation_id', conversationId).not('emoji', 'is', null);
  if (error) throw new Error(error.message);
  return data as Reaction[];
}

/** Sets my reaction (the same emoji again, or null, removes it). */
export async function reactMessage(messageId: string, emoji: string | null) {
  const { error } = await supabase.rpc('react_message', { _message: messageId, _emoji: emoji });
  if (error) throw new Error(error.message);
}

/** Deletes the conversation for me only (the other person keeps it); a new message brings it back. */
export async function deleteConversation(conversationId: string) {
  const { error } = await supabase.rpc('delete_conversation', { _conversation: conversationId });
  if (error) throw new Error(error.message);
}

/** Unsends my own message for both people. */
export async function deleteMessage(messageId: string): Promise<Message> {
  const { data, error } = await supabase.rpc('delete_message', { _message: messageId });
  if (error) throw new Error(error.message);
  return data as Message;
}

/* ---------- Attachments ---------- */

const OK_TYPES = /^(image\/(jpeg|png|webp|gif|heic)|application\/pdf|text\/plain|application\/(msword|vnd\.ms-excel|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)))$/;
const BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic',
  pdf: 'application/pdf', txt: 'text/plain', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
export const fileType = (f: File) => (OK_TYPES.test(f.type) ? f.type : BY_EXT[(f.name.split('.').pop() ?? '').toLowerCase()] ?? '');
export function fileProblem(f: File): string | null {
  if (!fileType(f)) return `“${f.name}” can’t be sent. Use an image, PDF, Word, Excel, PowerPoint or text file.`;
  if (f.size > MAX_FILE_MB * 1048576) return `“${f.name}” is larger than ${MAX_FILE_MB} MB.`;
  return null;
}
export async function uploadMessageFile(conversationId: string, f: File): Promise<MessageFile> {
  const type = fileType(f);
  const safe = f.name.replace(/[^\w.-]+/g, '_').slice(-80) || 'file';
  const path = `${conversationId}/${crypto.randomUUID()}-${safe}`;
  const { error } = await supabase.storage.from('message-files').upload(path, f, { contentType: type, upsert: false });
  if (error) throw new Error(`“${f.name}” didn’t upload: ${error.message}`);
  return { path, name: f.name, size: f.size, type };
}
const urls = new Map<string, { url: string; until: number }>();
export async function fileUrl(f: MessageFile) {
  const hit = urls.get(f.path);
  if (hit && hit.until > Date.now()) return hit.url;
  const { data, error } = await supabase.storage.from('message-files').createSignedUrl(f.path, 3600);
  if (error || !data) throw new Error(error?.message ?? 'Could not open the file');
  urls.set(f.path, { url: data.signedUrl, until: Date.now() + 50 * 60_000 });
  return data.signedUrl;
}

/* ---------- Live ---------- */

/** One conversation: new messages, read status, typing and online presence. Reconnects by itself. */
export function joinConversation(
  conversationId: string,
  me: string,
  on: { message: (m: Message) => void; reaction?: (r: Reaction) => void; read: (userId: string, at: string) => void; presence: (online: boolean, typing: boolean) => void; reconnected: () => void },
) {
  let typingUntil = 0;
  let joinedOnce = false;
  let recheck: ReturnType<typeof setTimeout> | null = null;
  const evaluate = () => {
    const state = channel.presenceState<{ typing_until?: number }>();
    const others = Object.entries(state).filter(([k]) => k !== me).flatMap(([, v]) => v);
    const until = Math.max(0, ...others.map((o) => o.typing_until ?? 0));
    on.presence(others.length > 0, until > Date.now());
    if (recheck) clearTimeout(recheck);
    if (until > Date.now()) recheck = setTimeout(evaluate, until - Date.now() + 100);
  };
  const channel: RealtimeChannel = supabase
    .channel(`dm:${conversationId}`, { config: { presence: { key: me } } })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` }, (p) => on.message(p.new as Message))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` }, (p) => on.message(p.new as Message))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions', filter: `conversation_id=eq.${conversationId}` }, (p) => {
      if (p.new && 'message_id' in p.new) on.reaction?.(p.new as Reaction);
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversation_participants', filter: `conversation_id=eq.${conversationId}` }, (p) => {
      const r = p.new as { user_id: string; last_read_at: string | null };
      if (r.last_read_at) on.read(r.user_id, r.last_read_at);
    })
    .on('presence', { event: 'sync' }, evaluate)
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel.track({ typing_until: 0 });
        if (joinedOnce) on.reconnected();
        joinedOnce = true;
      }
    });
  return {
    typing: () => {
      const now = Date.now();
      if (now < typingUntil - 2000) return;
      typingUntil = now + 4000;
      void channel.track({ typing_until: typingUntil });
    },
    leave: () => {
      if (recheck) clearTimeout(recheck);
      void supabase.removeChannel(channel);
    },
  };
}

/** Calls `cb` (debounced) whenever any of my conversations, messages or read statuses change. */
export function onMessagesChanged(cb: () => void, name = 'dm-any') {
  let t: ReturnType<typeof setTimeout> | null = null;
  const fire = () => {
    if (t) clearTimeout(t);
    t = setTimeout(cb, 300);
  };
  const channel = supabase
    .channel(`${name}-${crypto.randomUUID()}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, fire)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_participants' }, fire)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, fire)
    .subscribe((s) => {
      if (s === 'SUBSCRIBED') fire(); // also after reconnecting
    });
  return () => {
    if (t) clearTimeout(t);
    void supabase.removeChannel(channel);
  };
}

/** Unread messages, kept up to date live (sidebar badge). */
export function useUnreadMessages() {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => void fetchUnreadCount().then((x) => alive && setN(x));
    load();
    const off = onMessagesChanged(load, 'dm-unread');
    return () => {
      alive = false;
      off();
    };
  }, []);
  return n;
}

export function shortTime(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  if (now.getTime() - d.getTime() < 6 * 86_400_000) return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
export const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
