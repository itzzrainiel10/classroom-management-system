// Private messages (student ↔ instructor). Same server functions as the Instructor website, so both
// show the same conversations, read status and notifications. See the private_messages migration.
import type { RealtimeChannel } from '@supabase/supabase-js';
import { randomUUID } from 'expo-crypto';

import type { OutboxOp } from './offline';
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
  /** When the other person last read the conversation ("Seen"). */
  other_last_read_at: string | null;
  /** False once you no longer share an active class (history stays readable). */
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
  /** Only on this phone: not stored yet. */
  _status?: 'sending' | 'queued' | 'failed';
};

/** "Instructor", "Student" or "Classmate" for the other person. */
export const roleLabel = (c: { kind?: string; other_role: string }) => (c.kind === 'classmates' ? 'Classmate' : c.other_role === 'instructor' ? 'Instructor' : 'Student');

export const MAX_MESSAGE = 4000;
export const MAX_FILE_MB = 10;
export const PAGE = 40;

function client() {
  if (!supabase) throw new Error('Not connected to the server');
  return supabase;
}
function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

export async function fetchConversations(): Promise<Conversation[]> {
  return (must(await client().rpc('my_conversations')) as Conversation[]) ?? [];
}

export async function fetchContacts(): Promise<Contact[]> {
  return (must(await client().rpc('message_contacts')) as Contact[]) ?? [];
}

export async function fetchUnreadCount(): Promise<number> {
  const { data, error } = await client().rpc('my_unread_message_count');
  return error ? 0 : ((data as number) ?? 0);
}

/** Opens (or creates) the one conversation with this person. */
export async function startConversation(otherId: string, classId?: string | null): Promise<string> {
  return must(await client().rpc('start_conversation', { _other: otherId, _class_id: classId ?? null })) as string;
}

/** Instructor: message a student from a class roster (by email). */
export async function startConversationWithStudent(classId: string, email: string): Promise<string> {
  return must(await client().rpc('start_conversation_with_student', { _class_id: classId, _email: email })) as string;
}

/** Newest messages first; `before` loads older ones. */
export async function fetchMessages(conversationId: string, before?: string): Promise<Message[]> {
  let q = client().from('messages').select('*').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(PAGE);
  if (before) q = q.lt('created_at', before);
  return must(await q) as Message[];
}

export const newClientId = () => randomUUID();

/** Sends now; returns null when offline (network error) so the caller can queue it. Server refusals throw. */
export async function sendMessageNow(conversationId: string, body: string, attachments: MessageFile[], clientId: string): Promise<Message | null> {
  const { data, error } = await client().rpc('send_message', { _conversation: conversationId, _body: body, _attachments: attachments, _client_id: clientId });
  if (error) {
    if (error.code) throw new Error(error.message);
    return null;
  }
  return data as Message;
}

/** Queued in the outbox when offline; the client id makes a retry safe. */
export const sendMessageOp = (conversationId: string, body: string, attachments: MessageFile[], clientId: string, label: string): { op: OutboxOp; label: string } => ({
  op: { kind: 'rpc', fn: 'send_message', args: { _conversation: conversationId, _body: body, _attachments: attachments, _client_id: clientId } },
  label: `Message to ${label}`,
});

export async function markRead(conversationId: string) {
  await client().rpc('mark_conversation_read', { _conversation: conversationId });
}

export async function setArchived(conversationId: string, archived: boolean) {
  must(await client().rpc('set_conversation_archived', { _conversation: conversationId, _archived: archived }));
}

export async function searchMessages(q: string): Promise<{ conversation_id: string; message_id: string; body: string; created_at: string; sender_id: string }[]> {
  if (q.trim().length < 2) return [];
  return (must(await client().rpc('search_messages', { _q: q })) as never[]) ?? [];
}

/* ---------- Reactions and deleting ---------- */

export const REACTIONS = ['❤️', '😆', '😮', '😢', '😡', '👍'] as const;
export type Reaction = { message_id: string; user_id: string; emoji: string | null };

export async function fetchReactions(conversationId: string): Promise<Reaction[]> {
  const { data, error } = await client().from('message_reactions').select('message_id, user_id, emoji').eq('conversation_id', conversationId).not('emoji', 'is', null);
  if (error) throw new Error(error.message);
  return data as Reaction[];
}

/** Sets my reaction (the same emoji again, or null, removes it). */
export async function reactMessage(messageId: string, emoji: string | null) {
  const { error } = await client().rpc('react_message', { _message: messageId, _emoji: emoji });
  if (error) throw new Error(error.message);
}

/** Deletes the conversation for me only (the other person keeps it); a new message brings it back. */
export async function deleteConversation(conversationId: string) {
  const { error } = await client().rpc('delete_conversation', { _conversation: conversationId });
  if (error) throw new Error(error.message);
}

/** Unsends my own message for both people. */
export async function deleteMessage(messageId: string): Promise<Message> {
  const { data, error } = await client().rpc('delete_message', { _message: messageId });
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
export const fileType = (name: string, mime?: string | null) => (mime && OK_TYPES.test(mime) ? mime : BY_EXT[(name.split('.').pop() ?? '').toLowerCase()] ?? '');

export function fileProblem(f: { name: string; size?: number | null; mimeType?: string | null }): string | null {
  if (!fileType(f.name, f.mimeType)) return `“${f.name}” can’t be sent. Use a photo, PDF, Word, Excel, PowerPoint or text file.`;
  if ((f.size ?? 0) > MAX_FILE_MB * 1048576) return `“${f.name}” is larger than ${MAX_FILE_MB} MB.`;
  return null;
}

/** Uploads to the conversation's private folder (needs internet). */
export async function uploadMessageFile(conversationId: string, f: { uri: string; name: string; size?: number | null; mimeType?: string | null }): Promise<MessageFile> {
  const c = client();
  const type = fileType(f.name, f.mimeType);
  const safe = f.name.replace(/[^\w.-]+/g, '_').slice(-80) || 'file';
  const path = `${conversationId}/${randomUUID()}-${safe}`;
  const body = await (await fetch(f.uri)).arrayBuffer();
  if (body.byteLength > MAX_FILE_MB * 1048576) throw new Error(`“${f.name}” is larger than ${MAX_FILE_MB} MB.`);
  const { error } = await c.storage.from('message-files').upload(path, body, { contentType: type, upsert: false });
  if (error) throw new Error(`“${f.name}” didn’t upload: ${error.message}`);
  return { path, name: f.name, size: f.size ?? body.byteLength, type };
}

const urlCache = new Map<string, { url: string; until: number }>();
/** Short-lived link to an attachment (private bucket; members only). */
export async function fileUrl(f: MessageFile): Promise<string> {
  const hit = urlCache.get(f.path);
  if (hit && hit.until > Date.now()) return hit.url;
  const { data, error } = await client().storage.from('message-files').createSignedUrl(f.path, 3600);
  if (error || !data) throw new Error(error?.message ?? 'Could not open the file');
  urlCache.set(f.path, { url: data.signedUrl, until: Date.now() + 50 * 60_000 });
  return data.signedUrl;
}

/* ---------- Live (Supabase Realtime: reconnects by itself; row-level security filters) ---------- */

/**
 * New messages and read status for one conversation, plus typing / online presence.
 * Returns a function that sends "typing" and one that closes the channel.
 */
export function joinConversation(
  conversationId: string,
  me: string,
  on: {
    message: (m: Message) => void;
    reaction?: (r: Reaction) => void;
    read: (userId: string, at: string) => void;
    presence: (online: boolean, typing: boolean) => void;
    reconnected: () => void;
  },
) {
  const c = client();
  let typingUntil = 0;
  let joinedOnce = false;
  let recheck: ReturnType<typeof setTimeout> | null = null;
  const evaluate = () => {
    const state = channel.presenceState<{ typing_until?: number }>();
    const others = Object.entries(state).filter(([k]) => k !== me).flatMap(([, v]) => v);
    const until = Math.max(0, ...others.map((o) => o.typing_until ?? 0));
    on.presence(others.length > 0, until > Date.now());
    // "typing…" goes away by itself when they stop.
    if (recheck) clearTimeout(recheck);
    if (until > Date.now()) recheck = setTimeout(evaluate, until - Date.now() + 100);
  };
  const channel: RealtimeChannel = c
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
        // After a dropped connection: fetch anything that arrived meanwhile.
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
      void c.removeChannel(channel);
    },
  };
}

export const fmtSizeShort = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** "3:15 PM" today, "Mon 3:15 PM" this week, else "Nov 2". */
export function shortTime(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  if (now.getTime() - d.getTime() < 6 * 86_400_000) return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
