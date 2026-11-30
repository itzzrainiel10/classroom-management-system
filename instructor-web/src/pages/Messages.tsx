import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { Icon } from '../components/icons';
import { Avatar, Confirm, Empty, ErrorNote, Loading, PageHeader } from '../components/ui';
import { useAuth } from '../services/auth';
import { activeAgo, isOnline, useContactsPresence } from '../services/presence';
import {
  ATTACH_ACCEPT,
  REACTIONS,
  deleteConversation,
  deleteMessage,
  fetchReactions,
  reactMessage,
  MAX_MESSAGE,
  PAGE,
  fetchContacts,
  fetchConversations,
  fetchMessages,
  fileProblem,
  fileUrl,
  fmtSize,
  joinConversation,
  markRead,
  onMessagesChanged,
  searchMessages,
  sendMessage,
  setArchived,
  shortTime,
  startConversation,
  uploadMessageFile,
  type Contact,
  type Conversation,
  type Message,
  type MessageFile,
  type Reaction,
} from '../services/messages';

/** Newest first; a message with the same client id replaces its placeholder. */
function upsert(list: Message[], m: Message) {
  const i = list.findIndex((x) => x.id === m.id || (!!m.client_id && x.client_id === m.client_id));
  const next = [...list];
  if (i >= 0) next[i] = m;
  else next.push(m);
  return next.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
};

/** Private messages with students: conversation list + chat (one pane at a time on small screens). */
export default function Messages() {
  const { session } = useAuth();
  const me = session?.user.id ?? '';
  // Last active time of everyone you message (green dot / "Active 5 min ago").
  const presence = useContactsPresence();
  const [params, setParams] = useSearchParams();
  const openId = params.get('c');
  const [convs, setConvs] = useState<Conversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'inbox' | 'archived'>('inbox');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Awaited<ReturnType<typeof searchMessages>>>([]);
  const [picking, setPicking] = useState(false);
  // A conversation you deleted is hidden from the list until a new message arrives; opening it again
  // takes the student's name and classes from your contacts.
  const [hidden, setHidden] = useState<Conversation | null>(null);
  useEffect(() => {
    if (!openId || !convs || convs.some((c) => c.id === openId)) return setHidden(null);
    let alive = true;
    void fetchContacts()
      .then((list) => {
        const c = list.find((x) => x.conversation_id === openId);
        if (!alive || !c) return;
        setHidden({
          id: openId,
          other_id: c.user_id,
          other_name: c.full_name,
          other_role: c.role === 'instructor' ? 'instructor' : 'student',
          other_email: c.email,
          other_student_number: c.student_number,
          other_section: c.section_name,
          class_label: c.classes[0] ? [c.classes[0].code, c.classes[0].section].filter(Boolean).join(' · ') : '',
          classes: c.classes,
          last_message_at: null,
          last_message_preview: '',
          last_sender_id: null,
          unread: 0,
          archived: false,
          other_last_read_at: null,
          can_send: true,
          created_at: new Date().toISOString(),
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [openId, convs]);

  const load = useCallback(async () => {
    try {
      setConvs(await fetchConversations());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
    return onMessagesChanged(() => void load(), 'dm-list');
  }, [load]);

  useEffect(() => {
    if (q.trim().length < 2) return setHits([]);
    const t = setTimeout(() => void searchMessages(q).then(setHits).catch(() => setHits([])), 350);
    return () => clearTimeout(t);
  }, [q]);

  const open = (id: string | null) => {
    setPicking(false);
    const next = new URLSearchParams(params);
    if (id) next.set('c', id);
    else next.delete('c');
    setParams(next);
  };

  const term = q.trim().toLowerCase();
  // A conversation shows up once someone has written in it (or while it is open).
  const list = (convs ?? [])
    .filter((c) => !!c.last_message_at || c.id === openId)
    .filter((c) => (tab === 'archived' ? c.archived : !c.archived))
    .filter((c) => !term || `${c.other_name} ${c.other_email} ${c.other_student_number} ${c.class_label} ${c.classes.map((x) => x.code).join(' ')} ${c.last_message_preview}`.toLowerCase().includes(term));
  const archivedCount = (convs ?? []).filter((c) => c.archived && !!c.last_message_at).length;
  const current = convs?.find((c) => c.id === openId) ?? (hidden?.id === openId ? hidden : null);
  const byId = new Map((convs ?? []).map((c) => [c.id, c]));

  return (
    <>
      <PageHeader title="Messages" subtitle="Private conversations with the students in your classes. They answer from the mobile app." />
      {error ? <ErrorNote message={error} /> : null}
      <div className={`dm${openId || picking ? ' dm-open' : ''}`}>
        <aside className="card dm-list">
          <div className="dm-list-head">
            <div className="search">
              <Icon name="search" size={16} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search students, subjects, messages" aria-label="Search conversations" />
            </div>
            <button className="btn btn-primary btn-sm" onClick={() => setPicking(true)}>
              <Icon name="plus" size={14} /> New
            </button>
          </div>
          <div className="view-toggle dm-tabs">
            <button type="button" className={tab === 'inbox' ? 'on' : ''} onClick={() => setTab('inbox')}>
              Inbox
            </button>
            <button type="button" className={tab === 'archived' ? 'on' : ''} onClick={() => setTab('archived')}>
              Archived{archivedCount ? ` (${archivedCount})` : ''}
            </button>
          </div>
          <div className="dm-rows">
            {!convs ? <Loading /> : null}
            {convs && !list.length && !hits.length ? (
              <Empty
                icon="mail"
                title={term ? 'No match' : tab === 'archived' ? 'No archived conversations' : 'No messages yet'}
                body={term ? 'Try another name, subject or word.' : tab === 'archived' ? 'Archived conversations come back when a new message arrives.' : 'Start one with “New”.'}
              />
            ) : null}
            {list.map((c) => (
              <button key={c.id} className={`dm-row${c.id === openId ? ' on' : ''}${c.unread ? ' unread' : ''}`} onClick={() => open(c.id)}>
                {/* Green dot while they have the app or website open. */}
                <span className="dm-avatar">
                  <Avatar name={c.other_name} />
                  {isOnline(presence.get(c.other_id)) ? <span className="dm-online" aria-label="Online" /> : null}
                </span>
                <span className="dm-row-text">
                  <span className="dm-row-top">
                    <b>{c.other_name}</b>
                    <time>{shortTime(c.last_message_at ?? c.created_at)}</time>
                  </span>
                  <small>
                    {[
                      isOnline(presence.get(c.other_id)) ? '' : activeAgo(presence.get(c.other_id)),
                      c.other_role === 'student' ? c.other_section || 'Student' : 'Instructor',
                      c.class_label,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                  <span className="dm-row-bottom">
                    <span className="dm-preview">{c.last_message_preview ? `${c.last_sender_id === me ? 'You: ' : ''}${c.last_message_preview}` : 'No messages yet'}</span>
                    {c.unread ? <span className="dm-count">{c.unread > 99 ? '99+' : c.unread}</span> : null}
                  </span>
                </span>
              </button>
            ))}
            {hits.length ? (
              <>
                <div className="dm-section">Messages containing “{q.trim()}”</div>
                {hits.map((h) => (
                  <button key={h.message_id} className="dm-row" onClick={() => open(h.conversation_id)}>
                    <span className="dm-row-text">
                      <span className="dm-row-top">
                        <b>{byId.get(h.conversation_id)?.other_name ?? 'Conversation'}</b>
                        <time>{shortTime(h.created_at)}</time>
                      </span>
                      <span className="dm-preview">
                        {h.sender_id === me ? 'You: ' : ''}
                        {h.body}
                      </span>
                    </span>
                  </button>
                ))}
              </>
            ) : null}
          </div>
        </aside>

        <section className="card dm-chat">
          {picking ? (
            <ContactPicker onBack={() => setPicking(false)} onOpen={(id) => open(id)} />
          ) : current ? (
            <Chat key={current.id} conv={current} me={me} lastSeen={presence.get(current.other_id) ?? null} onBack={() => open(null)} onChanged={load} />
          ) : openId && convs ? (
            <Empty icon="mail" title="Conversation not found" body="It may belong to another account." />
          ) : (
            <Empty icon="mail" title="Select a conversation" body="Or start a new one with a student from your classes." />
          )}
        </section>
      </div>
    </>
  );
}

function ContactPicker({ onBack, onOpen }: { onBack: () => void; onOpen: (id: string) => void }) {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    fetchContacts()
      .then(setContacts)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);
  const term = q.trim().toLowerCase();
  const list = (contacts ?? []).filter(
    (c) => !term || `${c.full_name} ${c.email} ${c.student_number} ${c.section_name} ${c.classes.map((x) => `${x.code} ${x.title} ${x.section}`).join(' ')}`.toLowerCase().includes(term),
  );
  const pick = async (c: Contact) => {
    if (c.conversation_id) return onOpen(c.conversation_id);
    setBusy(c.user_id);
    try {
      onOpen(await startConversation(c.user_id, c.classes[0]?.class_id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="dm-picker">
      <div className="dm-chat-head">
        <button className="btn btn-ghost btn-sm dm-back" onClick={onBack} aria-label="Back">
          <Icon name="arrowLeft" size={16} />
        </button>
        <b>New message</b>
      </div>
      <div className="dm-picker-body">
        <div className="search">
          <Icon name="search" size={16} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, section or subject" aria-label="Search students" />
        </div>
        {err ? <ErrorNote message={err} /> : null}
        {!contacts && !err ? <Loading /> : null}
        {contacts && !list.length ? <Empty icon="users" title={term ? 'No match' : 'No students yet'} body="Students appear here once they are enrolled in your classes and have signed in to the app." /> : null}
        <div className="list">
          {list.map((c) => (
            <button key={c.user_id} className="list-item dm-contact" onClick={() => void pick(c)} disabled={!!busy}>
              <Avatar name={c.full_name} />
              <div className="grow">
                <b>{c.full_name}</b>
                <small>{[c.student_number, c.section_name, c.email].filter(Boolean).join(' · ')}</small>
                <small>{c.classes.map((x) => `${x.code}${x.section ? ` · ${x.section}` : ''}`).join(', ')}</small>
              </div>
              {busy === c.user_id ? <span className="muted">Opening…</span> : <Icon name="mail" size={16} />}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Chat({ conv, me, lastSeen, onBack, onChanged }: { conv: Conversation; me: string; lastSeen: string | null; onBack: () => void; onChanged: () => Promise<void> }) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [otherRead, setOtherRead] = useState<string | null>(conv.other_last_read_at);
  const [online, setOnline] = useState(false);
  // Online when they have the app or website open anywhere (not only this chat); else last active.
  const onlineNow = online || isOnline(lastSeen);
  const [typing, setTyping] = useState(false);
  const [info, setInfo] = useState(false);
  const [dots, setDots] = useState(false);
  /** message id → user id → emoji */
  const [reactions, setReactions] = useState<Record<string, Record<string, string>>>({});
  const [picker, setPicker] = useState<string | null>(null);
  const applyReaction = useCallback((r: Reaction) => {
    setReactions((cur) => {
      const forMsg = { ...(cur[r.message_id] ?? {}) };
      if (r.emoji) forMsg[r.user_id] = r.emoji;
      else delete forMsg[r.user_id];
      return { ...cur, [r.message_id]: forMsg };
    });
  }, []);
  const live = useRef<ReturnType<typeof joinConversation> | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);

  const seen = useCallback(() => {
    if (document.visibilityState === 'visible') void markRead(conv.id).catch(() => {});
  }, [conv.id]);

  const loadLatest = useCallback(async () => {
    try {
      const [fresh, rx] = await Promise.all([fetchMessages(conv.id), fetchReactions(conv.id).catch(() => [] as Reaction[])]);
      const map: Record<string, Record<string, string>> = {};
      for (const r of rx) if (r.emoji) (map[r.message_id] ??= {})[r.user_id] = r.emoji;
      setReactions(map);
      setMessages((cur) => {
        const older = (cur ?? []).filter((m) => !m._status && fresh.length && m.created_at < fresh[fresh.length - 1].created_at);
        let next = [...fresh, ...older];
        for (const p of (cur ?? []).filter((m) => m._status)) next = upsert(next, p);
        return next;
      });
      setHasMore(fresh.length >= PAGE);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [conv.id]);

  useEffect(() => {
    void loadLatest().then(seen);
    const ch = joinConversation(conv.id, me, {
      message: (m) => {
        setMessages((cur) => upsert(cur ?? [], m));
        if (m.sender_id !== me) seen();
      },
      reaction: applyReaction,
      read: (uid, at) => {
        if (uid !== me) setOtherRead((r) => (r && r > at ? r : at));
      },
      presence: (o, t) => {
        setOnline(o);
        setTyping(t);
      },
      reconnected: () => void loadLatest(),
    });
    live.current = ch;
    const vis = () => document.visibilityState === 'visible' && seen();
    document.addEventListener('visibilitychange', vis);
    return () => {
      ch.leave();
      document.removeEventListener('visibilitychange', vis);
    };
  }, [conv.id, me, loadLatest, seen, applyReaction]);

  // Keep the newest message in view (unless reading older ones).
  const newestId = messages?.[0]?.client_id ?? messages?.[0]?.id;
  useEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [newestId, messages?.length, typing]);

  const onScroll = async () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 60 && hasMore && !loadingOlder && messages?.length) {
      const oldest = [...messages].reverse().find((m) => !m._status);
      if (!oldest) return;
      setLoadingOlder(true);
      const before = el.scrollHeight;
      try {
        const older = await fetchMessages(conv.id, oldest.created_at);
        setMessages((cur) => older.reduce(upsert, cur ?? []));
        setHasMore(older.length >= PAGE);
        requestAnimationFrame(() => {
          if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight - before;
        });
      } finally {
        setLoadingOlder(false);
      }
    }
  };

  const deliver = async (m: Message) => {
    setMessages((cur) => upsert(cur ?? [], { ...m, _status: 'sending' }));
    try {
      const saved = await sendMessage(conv.id, m.body, m.attachments, m.client_id!);
      setMessages((cur) => upsert(cur ?? [], saved));
    } catch (e) {
      setMessages((cur) => upsert(cur ?? [], { ...m, _status: 'failed' }));
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const send = async () => {
    const body = text.trim();
    if ((!body && !files.length) || sending) return;
    setSending(true);
    setErr(null);
    try {
      const attachments: MessageFile[] = [];
      for (const f of files) attachments.push(await uploadMessageFile(conv.id, f));
      const clientId = crypto.randomUUID();
      setText('');
      setFiles([]);
      atBottom.current = true;
      await deliver({ id: clientId, client_id: clientId, conversation_id: conv.id, sender_id: me, body, attachments, created_at: new Date().toISOString(), _status: 'sending' });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const react = async (m: Message, emoji: string) => {
    setPicker(null);
    const prev = reactions[m.id]?.[me] ?? null;
    const next = prev === emoji ? null : emoji;
    applyReaction({ message_id: m.id, user_id: me, emoji: next });
    try {
      await reactMessage(m.id, next);
    } catch (e) {
      applyReaction({ message_id: m.id, user_id: me, emoji: prev });
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  /** Confirmation dialog (styled like the rest of the portal). */
  const [ask, setAsk] = useState<{ title: string; body: string; confirmLabel: string; run: () => Promise<void> } | null>(null);

  const remove = (m: Message) =>
    setAsk({
      title: 'Delete this message?',
      body: 'It will be removed for both of you. This can’t be undone.',
      confirmLabel: 'Delete message',
      run: async () => {
        const gone = await deleteMessage(m.id);
        setMessages((cur) => upsert(cur ?? [], gone));
        setAsk(null);
      },
    });

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      const p = fileProblem(f);
      if (p) setErr(p);
      else next.push(f);
    }
    setFiles(next.slice(0, 5));
  };

  const archive = async () => {
    try {
      await setArchived(conv.id, !conv.archived);
      await onChanged();
      if (!conv.archived) onBack();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const removeConversation = () =>
    setAsk({
      title: `Delete the conversation with ${conv.other_name}?`,
      body: 'It is removed for you only. They keep their copy, and new messages will appear here again.',
      confirmLabel: 'Delete conversation',
      run: async () => {
        await deleteConversation(conv.id);
        setAsk(null);
        await onChanged();
        onBack();
      },
    });

  const ordered = useMemo(() => [...(messages ?? [])].reverse(), [messages]);
  const lastMine = messages?.find((m) => m.sender_id === me && !m._status);

  return (
    <>
      <div className="dm-chat-head">
        <button className="btn btn-ghost btn-sm dm-back" onClick={onBack} aria-label="Back to conversations">
          <Icon name="arrowLeft" size={16} />
        </button>
        <button className="dm-who" onClick={() => setInfo((v) => !v)} aria-expanded={info}>
          <span className="dm-avatar">
            <Avatar name={conv.other_name} />
            {onlineNow ? <span className="dm-online" aria-label="Online" /> : null}
          </span>
          <span className="dm-row-text">
            <b>{conv.other_name}</b>
            <small className={onlineNow && !typing ? 'dm-online-text' : undefined}>
              {typing
                ? 'typing…'
                : onlineNow
                  ? 'Online'
                  : lastSeen
                    ? activeAgo(lastSeen)
                    : [conv.other_role === 'student' ? 'Student' : 'Instructor', conv.class_label].filter(Boolean).join(' · ')}
            </small>
          </span>
        </button>
        <div className="dm-dots">
          <button className="btn btn-ghost btn-sm" onClick={() => setDots((v) => !v)} aria-haspopup="menu" aria-expanded={dots} aria-label="More: archive or delete" title="More">
            ⋮
          </button>
          {dots ? (
            <div className="dropdown dm-dots-menu" role="menu" onMouseLeave={() => setDots(false)}>
              <button role="menuitem" onClick={() => { setDots(false); setInfo(true); }}>
                <Icon name="user" size={14} /> Details
              </button>
              <button role="menuitem" onClick={() => { setDots(false); void archive(); }}>
                <Icon name="download" size={14} /> {conv.archived ? 'Unarchive' : 'Archive'}
              </button>
              <button role="menuitem" className="danger" onClick={() => { setDots(false); void removeConversation(); }}>
                <Icon name="trash" size={14} /> Delete conversation
              </button>
            </div>
          ) : null}
        </div>
      </div>
      {info ? (
        <div className="dm-info">
          <div>
            <b>{conv.other_name}</b> · {conv.other_role === 'student' ? 'Student' : 'Instructor'}
          </div>
          <div className="muted">{[conv.other_email, conv.other_student_number && `Student no. ${conv.other_student_number}`, conv.other_section && `Section ${conv.other_section}`].filter(Boolean).join(' · ')}</div>
          <div className="muted">
            {conv.classes.length ? `Your classes together: ${conv.classes.map((c) => `${c.code} · ${c.title}${c.section ? ` (${c.section})` : ''}`).join('; ')}` : 'No active class together.'}
          </div>
        </div>
      ) : null}
      <div className="dm-scroll" ref={scroller} onScroll={() => void onScroll()}>
        {loadingOlder ? <div className="dm-day">Loading older messages…</div> : null}
        {!messages ? <Loading /> : null}
        {messages && !messages.length ? <div className="dm-empty">Say hello to {conv.other_name}. Only the two of you can see this conversation.</div> : null}
        {ordered.map((m, i) => {
          const prev = ordered[i - 1];
          const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
          const mine = m.sender_id === me;
          return (
            <div key={m.client_id ?? m.id}>
              {newDay ? <div className="dm-day">{dayLabel(m.created_at)}</div> : null}
              <div className={`dm-msg${mine ? ' mine' : ''}`}>
                {m.deleted_at ? (
                  <div className="dm-bubble dm-deleted">{mine ? 'You deleted a message' : 'Message deleted'}</div>
                ) : (
                <div className="dm-line">
                {!m._status ? (
                  <div className="dm-tools">
                    <button type="button" className="dm-tool" onClick={() => setPicker(picker === m.id ? null : m.id)} aria-label="React" title="React">
                      ☺
                    </button>
                    {mine ? (
                      <button type="button" className="dm-tool" onClick={() => void remove(m)} aria-label="Delete for everyone" title="Delete for everyone">
                        <Icon name="trash" size={13} />
                      </button>
                    ) : null}
                    {picker === m.id ? (
                      <div className="dm-react-bar" role="menu">
                        {REACTIONS.map((e) => (
                          <button key={e} type="button" role="menuitem" className={reactions[m.id]?.[me] === e ? 'on' : ''} onClick={() => void react(m, e)} aria-label={`React ${e}`}>
                            {e}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <div
                  className={`dm-bubble${m._status === 'failed' ? ' failed' : ''}`}
                  onContextMenu={(e) => {
                    if (m._status) return;
                    e.preventDefault();
                    setPicker(m.id);
                  }}>
                  {m.attachments.map((f) => (
                    <FileView key={f.path} f={f} />
                  ))}
                  {m.body ? <div className="dm-body">{m.body}</div> : null}
                  <time>{shortTime(m.created_at)}</time>
                </div>
                </div>
                )}
                {!m.deleted_at && reactions[m.id] && Object.keys(reactions[m.id]).length ? (
                  <span className="dm-reactions" title={Object.values(reactions[m.id]).join(' ')}>
                    {[...new Set(Object.values(reactions[m.id]))].join('')}
                    {Object.keys(reactions[m.id]).length > 1 ? ` ${Object.keys(reactions[m.id]).length}` : ''}
                  </span>
                ) : null}
                {m._status === 'sending' ? (
                  <small className="muted">Sending…</small>
                ) : m._status === 'failed' ? (
                  <button className="link dm-retry" onClick={() => void deliver(m)}>
                    Not sent · Retry
                  </button>
                ) : m.id === lastMine?.id ? (
                  <small className="muted">{otherRead && otherRead >= m.created_at ? 'Seen' : 'Sent'}</small>
                ) : null}
              </div>
            </div>
          );
        })}
        {typing ? <div className="dm-typing">{conv.other_name.split(/[ ,]/)[0]} is typing…</div> : null}
      </div>
      {err ? (
        <div style={{ padding: '0 14px' }}>
          <ErrorNote message={err} />
        </div>
      ) : null}
      {conv.can_send ? (
        <form
          className="dm-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}>
          {files.length ? (
            <div className="dm-files">
              {files.map((f, i) => (
                <span key={`${f.name}-${i}`} className="attach-chip">
                  <Icon name="file" size={13} /> {f.name} <small>{fmtSize(f.size)}</small>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>
                    <Icon name="x" size={12} />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <div className="dm-input-row">
            <button type="button" className="btn btn-ghost" onClick={() => fileInput.current?.click()} aria-label="Attach files" disabled={sending}>
              <Icon name="upload" size={18} />
            </button>
            <input ref={fileInput} type="file" multiple accept={ATTACH_ACCEPT} hidden onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }} />
            <textarea
              className="textarea dm-textarea"
              value={text}
              maxLength={MAX_MESSAGE}
              rows={1}
              placeholder="Write a message… (Enter to send, Shift+Enter for a new line)"
              aria-label="Message"
              onChange={(e) => {
                setText(e.target.value);
                if (e.target.value) live.current?.typing();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button className="btn btn-primary" type="submit" disabled={sending || (!text.trim() && !files.length)}>
              {sending ? 'Sending…' : 'Send'}
            </button>
          </div>
        </form>
      ) : (
        <div className="dm-closed muted">You no longer share an active class with {conv.other_name}, so new messages can’t be sent. The history stays here.</div>
      )}
      {ask ? <Confirm title={ask.title} body={ask.body} confirmLabel={ask.confirmLabel} danger onClose={() => setAsk(null)} onConfirm={ask.run} /> : null}
    </>
  );
}

function FileView({ f }: { f: MessageFile }) {
  const image = f.type.startsWith('image/');
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!image) return;
    let alive = true;
    void fileUrl(f)
      .then((u) => alive && setUrl(u))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [f, image]);
  const open = async () => window.open(url ?? (await fileUrl(f)), '_blank', 'noopener');
  if (image) {
    return (
      <button type="button" className="dm-image" onClick={() => void open()} aria-label={`Open ${f.name}`}>
        {url ? <img src={url} alt={f.name} /> : <span className="muted">Loading image…</span>}
      </button>
    );
  }
  return (
    <button type="button" className="attach-chip link-chip" onClick={() => void open()}>
      <Icon name="file" size={13} /> {f.name} <small>{fmtSize(f.size)}</small>
    </button>
  );
}
