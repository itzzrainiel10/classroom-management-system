import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Icon } from './icons';
import { Confirm } from './ui';
import { shortTime } from '../services/messages';

import { fmtDateTime } from '../services/format';
import {
  fetchAnnouncementMentionOptions,
  fetchThreadMessages,
  sendThreadMessage,
  REACTIONS,
  deleteThreadMessage,
  reactThreadMessage,
  threadInfo,
  type AnnouncementMentionOption,
  type AnnouncementMessage,
  type ThreadKind,
} from '../services/teaching';
import { supabase } from '../services/supabase';

const hasMentionToken = (message: string, name: string) => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)@${escaped}(?=$|\\s|[,.;!?])`, 'i').test(message);
};

/** Class discussion under an announcement, or the questions on an activity (`kind="activity"`). */
export function AnnouncementChat({ announcementId, kind = 'announcement' }: { announcementId: string; kind?: ThreadKind }) {
  const t = threadInfo(kind);
  const [messages, setMessages] = useState<AnnouncementMessage[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const lastTap = useRef<{ messageId: string; at: number } | null>(null);
  const [mentionOptions, setMentionOptions] = useState<AnnouncementMentionOption[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [selectedMentions, setSelectedMentions] = useState<AnnouncementMentionOption[]>([]);

  useEffect(() => {
    let active = true;
    void supabase.auth.getUser().then(({ data, error }) => {
      if (!active) return;
      if (error) {
        setError(error.message);
        return;
      }
      setCurrentUserId(data.user?.id ?? null);
    }).catch((e) => {
      if (active) setError(e instanceof Error ? e.message : 'Could not identify the signed-in user.');
    });
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      setMessages(await fetchThreadMessages(kind, announcementId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load messages.');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [announcementId, kind]);

  useEffect(() => {
    void load(true);
    if (kind === 'announcement') {
      void fetchAnnouncementMentionOptions(announcementId).then(setMentionOptions).catch((e) => {
        setError(e instanceof Error ? e.message : 'Could not load class members.');
      });
    }
    const channel = supabase
      .channel(`instructor-${kind}-chat-${announcementId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: t.table,
        filter: `${t.fk}=eq.${announcementId}`,
      }, () => void load())
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: t.reactions,
        filter: `${t.fk}=eq.${announcementId}`,
      }, () => void load())
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setError('Live updates are unavailable; messages will retry shortly.');
        }
      });
    const refresh = setInterval(() => void load(), 15_000);

    return () => {
      clearInterval(refresh);
      void supabase.removeChannel(channel);
    };
  }, [announcementId, load, kind, t.table, t.fk, t.reactions]);

  useEffect(() => {
    const element = thread.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await send();
  };

  /** Sends the message (Send button or Enter); it shows right away and reaches everyone live. */
  const send = async () => {
    const message = text.trim();
    if (!message || sending) return;
    const mentionedUserIds = selectedMentions
      .filter((mention) => hasMentionToken(message, mention.full_name))
      .map((mention) => mention.user_id);
    setSending(true);
    setError(null);
    try {
      const sent = await sendThreadMessage(kind, announcementId, message, mentionedUserIds);
      setMessages((current) => current.some((item) => item.id === sent.id) ? current : [...current, sent]);
      setText('');
      setSelectedMentions([]);
      setMentionQuery(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send your message.');
    } finally {
      setSending(false);
    }
  };

  const [picker, setPicker] = useState<string | null>(null);
  /** One reaction per person (like Messenger); the same emoji again removes it. */
  const react = async (item: AnnouncementMessage, emoji: string) => {
    setPicker(null);
    const prev = item.reactions?.find((r) => r.user_id === currentUserId)?.emoji ?? null;
    try {
      await reactThreadMessage(kind, item.id, prev === emoji ? null : emoji);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not react to the message.');
    }
  };
  const reactToMessage = (item: AnnouncementMessage) => react(item, '❤️');
  /** The message waiting for "Delete" to be confirmed (styled dialog, not the browser's). */
  const [toDelete, setToDelete] = useState<AnnouncementMessage | null>(null);
  const remove = (item: AnnouncementMessage) => setToDelete(item);

  const tapMessage = (item: AnnouncementMessage) => {
    const now = Date.now();
    const previous = lastTap.current;
    if (previous?.messageId === item.id && now - previous.at <= 350) {
      lastTap.current = null;
      void reactToMessage(item);
    } else {
      lastTap.current = { messageId: item.id, at: now };
    }
  };

  const updateText = (value: string) => {
    setText(value);
    setSelectedMentions((current) => current.filter((mention) => hasMentionToken(value, mention.full_name)));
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
    setSelectedMentions((current) => current.some((item) => item.user_id === mention.user_id) ? current : [...current, mention]);
  };

  const matchingMentions = mentionQuery === null
    ? []
    : mentionOptions.filter((item) => item.full_name.toLowerCase().replace(/\s+/g, ' ').includes(mentionQuery.toLowerCase().replace(/\s+/g, ' ')));
  const filteredMentions = mentionQuery === null
    ? []
    : (matchingMentions.length ? matchingMentions : mentionOptions).slice(0, 6);

  return (
    <section className="announcement-chat" aria-label="Messages">
      <header className="announcement-chat-head">
        <b>{kind === 'activity' ? 'Chats about this activity' : 'Messages'}</b>
        <small>{messages.filter((m) => !m.deleted_at).length} messages</small>
      </header>
      <p className="announcement-chat-muted">Hover a message to react or delete it (you can delete any message in your class). Double-click to ❤️.</p>
      <div className="announcement-chat-thread" ref={thread} aria-live="polite">
        {loading && !messages.length ? <p className="announcement-chat-muted">Loading messages…</p> : null}
        {!loading && !messages.length && !error ? <p className="announcement-chat-muted">No messages yet.</p> : null}
        {messages.map((item) => {
          const mine = item.author_id === currentUserId;
          if (item.deleted_at) {
            return (
              <div key={item.id} className={`dm-msg${mine ? ' mine' : ''}`}>
                <div className="dm-bubble dm-deleted">{mine ? 'You deleted a message' : `${item.author_name}’s message was deleted`}</div>
              </div>
            );
          }
          const counts = (item.reactions ?? []).reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.emoji]: (acc[r.emoji] ?? 0) + 1 }), {});
          const total = (item.reactions ?? []).length;
          return (
            <div key={item.id} className={`dm-msg${mine ? ' mine' : ''}`}>
            {!mine ? <small className="ann-author">{item.author_name}</small> : null}
            <div className="dm-line">
            <div className="dm-tools">
              <button type="button" className="dm-tool" onClick={() => setPicker(picker === item.id ? null : item.id)} aria-label="React" title="React">☺</button>
              <button type="button" className="dm-tool" onClick={() => void remove(item)} aria-label="Delete for everyone" title="Delete for everyone">
                <Icon name="trash" size={13} />
              </button>
              {picker === item.id ? (
                <div className="dm-react-bar" role="menu">
                  {REACTIONS.map((e) => (
                    <button key={e} type="button" role="menuitem" className={item.reactions?.some((r) => r.user_id === currentUserId && r.emoji === e) ? 'on' : ''} onClick={() => void react(item, e)} aria-label={`React ${e}`}>
                      {e}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <article
              key={item.id}
              className="dm-bubble ann-bubble"
              role="button"
              tabIndex={0}
              aria-label={`${mine ? 'Your message' : `Message from ${item.author_name}`}. Double-click to react with a heart.`}
              onClick={() => tapMessage(item)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  void reactToMessage(item);
                }
              }}>
              <div className="dm-body">{item.message}</div>
              <time title={fmtDateTime(item.created_at)}>{shortTime(item.created_at)}</time>
            </article>
            </div>
            {total ? (
              <span className="dm-reactions" title={(item.reactions ?? []).map((r) => r.emoji).join(' ')}>
                {Object.keys(counts).join('')}
                {total > 1 ? ` ${total}` : ''}
              </span>
            ) : null}
            </div>
          );
        })}
      </div>
      {error ? <p className="announcement-chat-error" role="alert">{error}</p> : null}
      {mentionQuery !== null ? (
        <div className="announcement-chat-mention-suggestions" role="listbox" aria-label="Class members">
          {!mentionOptions.length ? <p className="announcement-chat-muted">No active members are linked to this class.</p> : null}
          {mentionOptions.length && !matchingMentions.length && mentionQuery ? <p className="announcement-chat-muted">No exact match. Choose a class member:</p> : null}
          {filteredMentions.map((mention) => (
            <button key={mention.user_id} className="announcement-chat-mention-option" type="button" onClick={() => selectMention(mention)}>
              {mention.full_name}
            </button>
          ))}
        </div>
      ) : null}
      <form className="announcement-chat-composer" onSubmit={(event) => void submit(event)}>
        <textarea
          className="textarea"
          value={text}
          onChange={(event) => updateText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
          placeholder={kind === 'activity' ? 'Write in the activity chat… (Enter to send)' : 'Write a message… (Enter to send, Shift+Enter for a new line)'}
          maxLength={2000}
          rows={2}
          aria-label="Write a message"
        />
        <button className="btn btn-primary" type="submit" disabled={!text.trim() || sending}>
          {sending ? 'Sending…' : 'Send'}
        </button>
      </form>
      {toDelete ? (
        <Confirm
          title="Delete this message?"
          body={
            toDelete.author_id === currentUserId
              ? 'Your message will be removed for everyone in the class.'
              : `${toDelete.author_name}’s message will be removed for everyone in the class.`
          }
          confirmLabel="Delete message"
          danger
          onClose={() => setToDelete(null)}
          onConfirm={async () => {
            await deleteThreadMessage(kind, toDelete.id);
            setToDelete(null);
            await load();
          }}
        />
      ) : null}
    </section>
  );
}
