import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { Icon } from '../components/icons';
import { AnnouncementChat } from '../components/announcement-chat';
import { SubmissionsModal } from '../components/submissions-modal';
import { Pager, usePaged } from '../components/pager';
import { CardHead, Confirm, Empty, ErrorNote, Field, Loading, Modal, PageHeader, Tile } from '../components/ui';
import { toast } from '../components/toast';
import { useData } from '../hooks/useData';
import { fmtDateTime, fmtNum } from '../services/format';
import { downloadExcel } from '../services/excel';
import {
  CHECK_METHODS,
  deletePost,
  deleteQuiz,
  fetchAttempt,
  fetchMyClasses,
  fetchPosts,
  fetchQuizzes,
  fetchRoster,
  gradeAttempt,
  isManual,
  postAnnouncement,
  postAssignment,
  updateAssignment,
  updateAssignmentDue,
  ACCEPT_FILES,
  MAX_FILE_MB,
  attachmentUrl,
  fmtSize,
  setResultsReleased,
  type Announcement,
  type AssignmentRow,
  type Attachment,
  typeLabel,
  type Attempt,
  type ClassRef,
  type KeyedQuestion,
  type QuizRow,
} from '../services/teaching';

const classLabel = (c: ClassRef | null | undefined) => (c ? `${c.code} · ${c.title} (${c.section})` : '—');
const sectionLabel = (c: ClassRef | null | undefined) => (c ? [c.code, c.section].filter(Boolean).join(' · ') : '—');
const pct = (a: Attempt) => (a.total ? Math.round((a.score / a.total) * 100) : 0);
/** ISO → value for <input type="datetime-local"> in local time. */
export const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

/* ---------- Shared: class picker ---------- */

export function ClassSelect({ classes, value, onChange }: { classes: ClassRef[]; value: string; onChange: (id: string) => void }) {
  return (
    <Field label="Class" hint={classes.length ? undefined : 'Your classes appear once the administrator schedules a subject for you.'}>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {!classes.length ? <option value="">No classes yet</option> : null}
        {classes.map((c) => (
          <option key={c.id} value={c.id}>
            {classLabel(c)}
          </option>
        ))}
      </select>
    </Field>
  );
}

/* ---------- Quizzes & exams list ---------- */

export function InstructorQuizzes() {
  const { data, error, refresh } = useData(fetchQuizzes);
  const [del, setDel] = useState<QuizRow | null>(null);
  const { shown: pageQuizzes, paging } = usePaged(data ?? []);
  return (
    <>
      <PageHeader
        title="Quizzes & Exams"
        subtitle="Create assessments for your classes. Published ones appear right away to enrolled students in the mobile app."
        actions={
          <Link to="/quizzes/new" className="btn btn-primary">
            <Icon name="plus" size={16} /> Create quiz / exam
          </Link>
        }
      />
      {error ? <ErrorNote message={error} /> : null}
      <div className="card">
        {!data ? (
          <Loading />
        ) : data.length ? (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Class</th>
                    <th className="num">Questions</th>
                    <th>Status</th>
                    <th>Due</th>
                    <th className="num">Submitted</th>
                    <th className="num" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {pageQuizzes.map((q) => (
                    <tr key={q.id}>
                      <td>
                        <b>{q.title}</b> <span className="badge gray">{q.kind === 'exam' ? 'Exam' : 'Quiz'}</span>
                      </td>
                      <td>{classLabel(q.class)}</td>
                      <td className="num">{q.questions}</td>
                      <td>{q.status === 'published' ? <span className="badge green">Published</span> : <span className="badge gold">Draft</span>}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{q.due_at ? fmtDateTime(q.due_at) : 'No due date'}</td>
                      <td className="num">
                        {q.attempts.length}/{q.enrolled}
                      </td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}>
                        <Link to={`/results/${q.id}`} className="btn btn-secondary btn-sm">
                          Results
                        </Link>{' '}
                        <Link to={`/quizzes/${q.id}`} className="btn btn-secondary btn-sm">
                          Edit
                        </Link>{' '}
                        <button className="btn btn-ghost btn-sm" onClick={() => setDel(q)} aria-label={`Delete ${q.title}`}>
                          <Icon name="trash" size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager paging={paging} noun="quizzes & exams" />
          </>
        ) : (
          <Empty icon="clipboard" title="No quizzes or exams yet" body="Create one for any of your classes.">
            <Link to="/quizzes/new" className="btn btn-primary">
              Create quiz / exam
            </Link>
          </Empty>
        )}
      </div>
      {del ? (
        <Confirm
          title={`Delete “${del.title}”?`}
          body={del.attempts.length ? `${del.attempts.length} student answer(s) and scores will be deleted too. This can’t be undone.` : 'This can’t be undone.'}
          confirmLabel="Delete"
          danger
          onClose={() => setDel(null)}
          onConfirm={async () => {
            await deleteQuiz(del.id);
            setDel(null);
            await refresh();
          }}
        />
      ) : null}
    </>
  );
}

/* The quiz / exam editor lives in QuizEditor.tsx. */

/* ---------- Assignments & announcements ---------- */

function PostsPage({ kind }: { kind: 'assignments' | 'announcements' }) {
  const isTask = kind === 'assignments';
  const classes = useData(fetchMyClasses);
  const ids = classes.data?.map((c) => c.id) ?? [];
  const posts = useData(() => fetchPosts(ids), [ids.join(',')]);
  const [v, setV] = useState({ class_id: '', title: '', body: '', due: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [del, setDel] = useState<{ id: string; title: string; attachments?: Attachment[] } | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);
  const [subsFor, setSubsFor] = useState<{ id: string; class_id: string; title: string; due_at: string | null } | null>(null);
  /** The activity whose deadline is being changed (to reopen it). */
  const [dueFor, setDueFor] = useState<{ id: string; title: string; due_at: string | null } | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [fileKey, setFileKey] = useState(0);
  /** Other sections that get their own copy of the new post (like "post to several sections" on mobile). */
  const [also, setAlso] = useState<string[]>([]);
  const [editFor, setEditFor] = useState<AssignmentRow | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  // Opened from a message notification: ?class=…&announcement=… picks that class and opens its messages.
  const [search] = useSearchParams();
  const linkClass = isTask ? null : search.get('class');
  const linkAnnouncement = isTask ? null : search.get('announcement');
  const linkActivity = isTask ? search.get('activity') : null;

  const usedLink = useRef<string | null>(null);

  useEffect(() => {
    if (!classes.data?.length) return;
    const linkKey = `${linkClass}|${linkAnnouncement}`;
    if (linkClass && usedLink.current !== linkKey && classes.data.some((c) => c.id === linkClass)) {
      usedLink.current = linkKey; // only once per link, so picking another class afterwards sticks
      setV((x) => ({ ...x, class_id: linkClass }));
    } else if (!v.class_id) setV((x) => ({ ...x, class_id: classes.data![0].id }));
  }, [classes.data, v.class_id, linkClass, linkAnnouncement]);

  const submit = async () => {
    if (!v.class_id) return setMsg({ text: 'Choose a class (or create one).', ok: false });
    if (!v.title.trim()) return setMsg({ text: 'Enter a title.', ok: false });
    if (isTask && !v.due) return setMsg({ text: 'Set the deadline of the activity.', ok: false });
    if (!isTask && !v.body.trim()) return setMsg({ text: 'Write the announcement.', ok: false });
    const targets = [v.class_id, ...also.filter((id) => id !== v.class_id)];
    if (targets.length > 1) {
      const names = targets.map((id) => sectionLabel(clsOf(id))).join('\n');
      if (!window.confirm(`Post to ${targets.length} sections?\n\n${names}\n\nEach section gets its own copy, with its own ${isTask ? 'submissions and chats' : 'messages'}.`)) return;
    }
    setBusy(true);
    setMsg(null);
    const posted: string[] = [];
    try {
      if (isTask) {
        const big = files.find((f) => f.size > MAX_FILE_MB * 1048576);
        if (big) throw new Error(`“${big.name}” is larger than ${MAX_FILE_MB} MB.`);
      }
      // One copy per section, so each has its own submissions and chats.
      for (const class_id of targets) {
        if (isTask) await postAssignment({ class_id, title: v.title, description: v.body, due_at: v.due ? new Date(v.due).toISOString() : null }, files);
        else await postAnnouncement({ class_id, title: v.title, message: v.body });
        posted.push(class_id);
      }
      if (isTask) {
        setFiles([]);
        setFileKey((k) => k + 1);
      }
      setV({ ...v, title: '', body: '', due: '' });
      setAlso([]);
      setChatId(null);
      setMsg({
        text: `${isTask ? 'Activity' : 'Announcement'} posted${targets.length > 1 ? ` to ${targets.length} sections` : ''}. Enrolled students see it in the mobile app.`,
        ok: true,
      });
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      setMsg({ text: posted.length ? `Posted to ${posted.map((id) => sectionLabel(clsOf(id))).join(', ')}, then stopped: ${err}` : err, ok: false });
      setAlso((cur) => cur.filter((id) => !posted.includes(id)));
    } finally {
      setBusy(false);
      await posts.refresh();
    }
  };

  type Post = AssignmentRow | Announcement;
  const list: Post[] = isTask
    ? posts.data?.assignments ?? []
    : (posts.data?.announcements ?? []).filter((announcement) => announcement.class_id === v.class_id);
  const clsOf = (id: string) => classes.data?.find((c) => c.id === id);
  const recentAnnouncement = !isTask ? posts.data?.announcements.find((a) => a.class_id === v.class_id) : undefined;
  const linked = linkAnnouncement ? list.find((p) => p.id === linkAnnouncement) : undefined;
  const focusId = linked?.id ?? (isTask ? linkActivity : null);
  // Same split as the mobile app: open activities on top and closed ones (deadline passed) in
  // History; announcements from the last 7 days on top (always the newest) and older ones in History.
  const inHistory = (p: Post, i: number) =>
    p.id !== focusId && ('due_at' in p ? !!p.due_at && isClosed(p.due_at) : i > 0 && Date.now() - new Date(p.created_at).getTime() >= WEEK_MS);
  const current = list.filter((p, i) => !inHistory(p, i));
  const history = list.filter((p, i) => inHistory(p, i));
  if (isTask) history.sort((a, b) => ('due_at' in b ? b.due_at ?? '' : '').localeCompare('due_at' in a ? a.due_at ?? '' : ''));
  const { shown: pagePosts, paging: postPaging } = usePaged<Post>(current, isTask ? kind : v.class_id);
  const { shown: pageHistory, paging: historyPaging } = usePaged<Post>(history, isTask ? kind : v.class_id);
  const focusIndex = focusId ? current.findIndex((p) => p.id === focusId) : -1;
  useEffect(() => {
    if (focusIndex >= 0) postPaging.setPage(Math.floor(focusIndex / postPaging.size));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusIndex]);

  useEffect(() => {
    if (isTask) {
      // Opened from a question notification: /assignments?activity=<id> shows its questions.
      setChatId(linkActivity);
      return;
    }
    setChatId(linked?.id ?? recentAnnouncement?.id ?? null);
  }, [isTask, linked?.id, recentAnnouncement?.id, linkActivity]);

  useEffect(() => {
    if (linked) document.getElementById(`post-${linked.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [linked?.id]);

  const renderPost = (p: Post) => (
                <div key={p.id} id={`post-${p.id}`} className="post-entry">
                  <div className="list-item" style={{ alignItems: 'flex-start' }}>
                    <span className="ic">
                      <Icon name={isTask ? 'edit' : 'megaphone'} size={16} />
                    </span>
                    <div className="grow">
                      <div className="post-head">
                        <b className="post-title">{p.title}</b>
                        {'due_at' in p && p.due_at ? (
                          isClosed(p.due_at) ? (
                            <span className="badge red">Closed</span>
                          ) : (
                            <span className="badge green">Open</span>
                          )
                        ) : null}
                      </div>
                      <small style={{ display: 'block' }}>{classLabel(clsOf(p.class_id))}</small>
                      <small style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{'description' in p ? p.description : p.message}</small>
                      {'attachments' in p && p.attachments?.length ? (
                        <div className="attach-list" style={{ marginTop: 6 }}>
                          {p.attachments.map((a) => (
                            <button
                              key={a.path}
                              type="button"
                              className="attach-chip link-chip"
                              onClick={async () => {
                                try {
                                  window.open(await attachmentUrl(a), '_blank', 'noopener');
                                } catch (e) {
                                  setMsg({ text: e instanceof Error ? e.message : String(e), ok: false });
                                }
                              }}>
                              <Icon name="download" size={13} /> <span className="attach-name">{a.name}</span> <small>{fmtSize(a.size)}</small>
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <small style={{ display: 'block', color: 'var(--muted)' }}>
                        Posted {fmtDateTime(p.created_at)}
                        {'due_at' in p && p.due_at ? (
                          <span style={isClosed(p.due_at) ? { color: 'var(--danger)', fontWeight: 600 } : undefined}> · Due {fmtDateTime(p.due_at)}</span>
                        ) : null}
                      </small>
                      {'turned_in' in p ? (
                        <small style={{ display: 'block', color: 'var(--text-soft)' }}>
                          {p.turned_in} of {p.enrolled} turned in · {p.done} of {p.enrolled} done
                          {p.attachments?.length ? ` · ${p.attachments.length} file${p.attachments.length === 1 ? '' : 's'}` : ''}
                        </small>
                      ) : null}
                      <div className="post-actions">
                    {!isTask ? (
                      <button
                        className="btn btn-secondary btn-sm"
                        type="button"
                        aria-expanded={chatId === p.id}
                        onClick={() => setChatId((current) => current === p.id ? null : p.id)}>
                        {chatId === p.id ? 'Hide Messages' : 'Messages'}
                      </button>
                    ) : (
                      <>
                      <button className="btn btn-secondary btn-sm" type="button" onClick={() => setSubsFor({ id: p.id, class_id: p.class_id, title: p.title, due_at: 'due_at' in p ? p.due_at : null })}>
                        <Icon name="upload" size={14} /> Submissions
                      </button>
                      <button className="btn btn-secondary btn-sm" type="button" aria-expanded={chatId === p.id} onClick={() => setChatId((current) => (current === p.id ? null : p.id))}>
                        {chatId === p.id ? 'Hide chats' : 'Chats'}
                      </button>
                      {'due_at' in p ? (
                        <button
                          className={`btn btn-sm ${p.due_at && isClosed(p.due_at) ? 'btn-primary' : 'btn-secondary'}`}
                          type="button"
                          onClick={() => setDueFor({ id: p.id, title: p.title, due_at: p.due_at })}>
                          <Icon name="calendar" size={14} /> {p.due_at && isClosed(p.due_at) ? 'Reopen' : 'Change deadline'}
                        </button>
                      ) : null}
                      {'turned_in' in p ? (
                        <button className="btn btn-secondary btn-sm" type="button" onClick={() => setEditFor(p)}>
                          <Icon name="edit" size={14} /> Edit
                        </button>
                      ) : null}
                      </>
                    )}
                    <button className="btn btn-ghost btn-sm post-delete" onClick={() => setDel({ id: p.id, title: p.title, attachments: 'attachments' in p ? p.attachments : [] })} aria-label={`Delete ${p.title}`}>
                      <Icon name="trash" size={14} />
                    </button>
                      </div>
                    </div>
                  </div>
                  {chatId === p.id ? <AnnouncementChat announcementId={p.id} kind={isTask ? 'activity' : 'announcement'} /> : null}
                </div>
  );

  return (
    <>
      <PageHeader
        title={isTask ? 'Activities' : 'Announcements'}
        subtitle={isTask ? 'Post activities with a deadline. Students turn in their work in the mobile app.' : 'Send a message to everyone enrolled in a class.'}
      />
      {classes.error ? <ErrorNote message={classes.error} /> : null}
      <div className="grid grid-2-even" style={{ alignItems: 'start' }}>
        <div className="card">
            <CardHead title={isTask ? 'Post an activity' : 'Post an announcement'} />
            {!classes.data ? (
              <Loading />
            ) : (
              <div className="card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <ClassSelect
                  classes={classes.data}
                  value={v.class_id}
                  onChange={(class_id) => {
                    setV({ ...v, class_id });
                    setAlso((cur) => cur.filter((id) => id !== class_id));
                    setChatId(null);
                  }}
                />
                {classes.data.length > 1 ? (
                  <Field label="Also post to (optional)" hint="Each section gets its own copy, with its own submissions and chats.">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {classes.data
                        .filter((c) => c.id !== v.class_id)
                        .map((c) => (
                          <label key={c.id} className={`check-row${also.includes(c.id) ? ' on' : ''}`}>
                            <input
                              type="checkbox"
                              checked={also.includes(c.id)}
                              onChange={() => setAlso((cur) => (cur.includes(c.id) ? cur.filter((x) => x !== c.id) : [...cur, c.id]))}
                            />
                            <span>
                              <b>{sectionLabel(c)}</b>
                              <small>{c.title}</small>
                            </span>
                          </label>
                        ))}
                    </div>
                  </Field>
                ) : null}
                <Field label="Title">
                  <input className="input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder={isTask ? 'e.g. Lab Activity 3 – Flexbox' : 'e.g. No class on Friday'} />
                </Field>
                <Field label={isTask ? 'Instructions (optional)' : 'Message'}>
                  <textarea className="textarea" value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} />
                </Field>
                {isTask ? (
                  <Field label="Attachments (optional)" hint={`PDF, Word, PowerPoint, Excel, images or ZIP · up to ${MAX_FILE_MB} MB each`}>
                    <input
                      key={fileKey}
                      className="input"
                      type="file"
                      multiple
                      accept={ACCEPT_FILES}
                      onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])])}
                    />
                  </Field>
                ) : null}
                {isTask && files.length ? (
                  <div className="attach-list">
                    {files.map((f, i) => (
                      <span key={i} className="attach-chip">
                        <Icon name="clipboard" size={13} /> {f.name} <small>{fmtSize(f.size)}</small>
                        <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>
                          <Icon name="x" size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
                {isTask ? (
                  <Field label="Deadline" required hint="Required. After the deadline the activity closes; you can reopen it by moving the deadline.">
                    <input className="input" type="datetime-local" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} />
                  </Field>
                ) : null}
                {msg ? msg.ok ? <div className="note"><Icon name="check" /><div>{msg.text}</div></div> : <ErrorNote message={msg.text} /> : null}
                <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => void submit()} disabled={busy}>
                  {busy
                    ? 'Posting…'
                    : also.filter((id) => id !== v.class_id).length
                      ? `Post to ${also.filter((id) => id !== v.class_id).length + 1} sections`
                      : isTask
                        ? 'Post activity'
                        : 'Post announcement'}
                </button>
              </div>
            )}
        </div>
        <div className="card">
          <CardHead title={isTask ? 'Posted activities' : 'Posted announcements'} sub={`${list.length} total`} />
          {!posts.data ? (
            <Loading />
          ) : list.length ? (
            <div className="list">
              {pagePosts.length ? pagePosts.map(renderPost) : <div className="card-pad"><small>{isTask ? "No open activities. Closed ones are in History." : "No recent announcements. Older ones are in History."}</small></div>}
              {current.length ? <Pager paging={postPaging} noun={isTask ? "activities" : "announcements"} /> : null}
              {history.length ? (
                <>
                  <button type="button" className="history-toggle" aria-expanded={showHistory} onClick={() => setShowHistory((x) => !x)}>
                    <Icon name="clock" size={16} />
                    <span className="grow">
                      <b>History ({history.length})</b>
                      <small>{isTask ? "Closed activities · open Submissions to see who turned in" : "Announcements older than a week"}</small>
                    </span>
                    <Icon name="chevronDown" size={16} />
                  </button>
                  {showHistory ? (
                    <>
                      {pageHistory.map(renderPost)}
                      <Pager paging={historyPaging} noun={isTask ? "activities" : "announcements"} />
                    </>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : (
            <Empty icon={isTask ? 'edit' : 'megaphone'} title={isTask ? 'No activities yet' : 'No announcements yet'} />
          )}
        </div>
      </div>
      {subsFor ? <SubmissionsModal assignment={subsFor} onClose={() => setSubsFor(null)} /> : null}
      {editFor ? (
        <EditActivityModal
          activity={editFor}
          classLabel={classLabel(clsOf(editFor.class_id))}
          onClose={() => setEditFor(null)}
          onSaved={async () => {
            setEditFor(null);
            await posts.refresh();
          }}
        />
      ) : null}
      {dueFor ? (
        <DeadlineModal
          activity={dueFor}
          onClose={() => setDueFor(null)}
          onSaved={async () => {
            setDueFor(null);
            await posts.refresh();
          }}
        />
      ) : null}
      {del ? (
        <Confirm
          title={`Delete “${del.title}”?`}
          body={del.attachments?.length ? `Students will no longer see it, and its ${del.attachments.length} attached file(s) will be deleted.` : 'Students will no longer see it.'}
          confirmLabel="Delete"
          danger
          onClose={() => setDel(null)}
          onConfirm={async () => {
            await deletePost(kind, del.id, del.attachments ?? []);
            setDel(null);
            await posts.refresh();
          }}
        />
      ) : null}
    </>
  );
}

const isClosed = (dueAt: string) => Date.now() > new Date(dueAt).getTime();
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Edit a posted activity (title, instructions, deadline, files), the same as Edit activity on mobile. */
function EditActivityModal({ activity, classLabel, onClose, onSaved }: { activity: AssignmentRow; classLabel: string; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(activity.title);
  const [body, setBody] = useState(activity.description ?? '');
  const [due, setDue] = useState(toLocalInput(activity.due_at));
  const [kept, setKept] = useState<Attachment[]>(activity.attachments ?? []);
  const [added, setAdded] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = due ? new Date(due) : null;
  const wasClosed = !!activity.due_at && isClosed(activity.due_at);
  const closedAfter = !!picked && picked.getTime() <= Date.now();

  const save = async () => {
    if (!title.trim()) return setError('Give the activity a title.');
    if (!picked || Number.isNaN(picked.getTime())) return setError('Set the deadline of the activity.');
    const big = added.find((f) => f.size > MAX_FILE_MB * 1048576);
    if (big) return setError(`“${big.name}” is larger than ${MAX_FILE_MB} MB.`);
    setBusy(true);
    setError(null);
    try {
      await updateAssignment(activity, { title, description: body, due_at: picked.toISOString() }, kept, added);
      toast.success(wasClosed && !closedAfter ? 'Activity reopened' : 'Activity saved', closedAfter ? 'The deadline has passed, so it stays closed.' : `Students can turn in until ${fmtDateTime(picked.toISOString())}.`);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Edit activity"
      sub={classLabel}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" type="button" onClick={() => void save()} disabled={busy}>
            {busy ? (added.length ? 'Uploading files…' : 'Saving…') : 'Save changes'}
          </button>
        </>
      }>
      <Field label="Title" required>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Field>
      <Field label="Instructions (optional)">
        <textarea className="textarea" value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <Field label="Deadline" required hint={closedAfter ? 'This time has passed: students can’t turn in. Pick a later time to reopen it.' : 'Students can turn in, update or unsubmit their work until this time.'}>
        <input className="input" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
      </Field>
      <Field label="Attachments" hint={`PDF, Word, PowerPoint, Excel, images or ZIP · up to ${MAX_FILE_MB} MB each`}>
        <input className="input" type="file" multiple accept={ACCEPT_FILES} onChange={(e) => setAdded([...added, ...Array.from(e.target.files ?? [])])} />
      </Field>
      {kept.length || added.length ? (
        <div className="attach-list">
          {kept.map((a) => (
            <span key={a.path} className="attach-chip">
              <Icon name="clipboard" size={13} /> {a.name} <small>{fmtSize(a.size)}</small>
              <button type="button" onClick={() => setKept(kept.filter((x) => x.path !== a.path))} aria-label={`Remove ${a.name}`}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
          {added.map((f, i) => (
            <span key={`new-${i}`} className="attach-chip">
              <Icon name="upload" size={13} /> {f.name} <small>{fmtSize(f.size)} · new</small>
              <button type="button" onClick={() => setAdded(added.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {error ? <ErrorNote message={error} /> : null}
    </Modal>
  );
}


/** Change an activity's deadline. A closed activity reopens when the deadline is moved later. */
function DeadlineModal({ activity, onClose, onSaved }: { activity: { id: string; title: string; due_at: string | null }; onClose: () => void; onSaved: () => void }) {
  const closed = !!activity.due_at && isClosed(activity.due_at);
  const suggested = () => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    d.setHours(23, 59, 0, 0);
    return d;
  };
  const [value, setValue] = useState(toLocalInput(closed || !activity.due_at ? suggested().toISOString() : activity.due_at));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = value ? new Date(value) : null;
  const stillClosed = !!picked && picked.getTime() <= Date.now();

  const save = async () => {
    if (!picked || Number.isNaN(picked.getTime())) return setError('Choose a date and time.');
    if (stillClosed) return setError('Choose a time in the future, or students still can’t turn in.');
    setBusy(true);
    setError(null);
    try {
      await updateAssignmentDue(activity.id, picked.toISOString());
      toast.success(closed ? 'Activity reopened' : 'Deadline changed', `Students can turn in until ${fmtDateTime(picked.toISOString())}.`);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={closed ? `Reopen “${activity.title}”` : `Change the deadline of “${activity.title}”`}
      sub={activity.due_at ? `${closed ? 'Closed since' : 'Currently due'} ${fmtDateTime(activity.due_at)}` : undefined}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" type="button" onClick={() => void save()} disabled={busy}>
            {busy ? 'Saving…' : closed ? 'Reopen activity' : 'Save deadline'}
          </button>
        </>
      }>
      <Field label="New deadline" required hint="Students can turn in, update or unsubmit their work until this time.">
        <input className="input" type="datetime-local" value={value} min={toLocalInput(new Date().toISOString())} onChange={(e) => setValue(e.target.value)} autoFocus />
      </Field>
      {error ? <ErrorNote message={error} /> : null}
    </Modal>
  );
}

export const InstructorAssignments = () => <PostsPage kind="assignments" />;
export const InstructorAnnouncements = () => <PostsPage kind="announcements" />;

/* ---------- Results ---------- */

export function InstructorResults() {
  const { data, error } = useData(fetchQuizzes);
  const navigate = useNavigate();
  const published = data?.filter((q) => q.status === 'published') ?? [];
  const all = published.flatMap((q) => q.attempts);
  const avg = all.length ? Math.round(all.reduce((n, a) => n + pct(a), 0) / all.length) : null;
  const toGrade = all.filter((a) => a.needs_grading).length;
  const { shown: pagePublished, paging } = usePaged(published);
  return (
    <>
      <PageHeader title="Monitor Results" subtitle="Scores and completion for your published quizzes and exams." />
      {error ? <ErrorNote message={error} /> : null}
      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-4">
            <Tile label="Published assessments" value={fmtNum(published.length)} />
            <Tile label="Submissions" value={fmtNum(all.length)} />
            <Tile label="Average score" value={avg == null ? '—' : `${avg}%`} />
            <Tile label="Essays to grade" value={fmtNum(toGrade)} sub={toGrade ? 'Open the quiz to grade' : 'All graded'} />
          </div>
          <div className="card">
            {published.length ? (
              <>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Assessment</th>
                        <th>Class</th>
                        <th className="num">Submitted</th>
                        <th className="num">Average</th>
                        <th className="num">Passed</th>
                        <th className="num">To grade</th>
                        <th className="num" aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {pagePublished.map((q) => {
                        const avgQ = q.attempts.length ? Math.round(q.attempts.reduce((n, a) => n + pct(a), 0) / q.attempts.length) : null;
                        const passed = q.attempts.filter((a) => pct(a) >= q.passing_score).length;
                        const grade = q.attempts.filter((a) => a.needs_grading).length;
                        return (
                          <tr key={q.id} className="clickable" onClick={() => navigate(`/results/${q.id}`)}>
                            <td>
                              <b>{q.title}</b> <span className="badge gray">{q.kind === 'exam' ? 'Exam' : 'Quiz'}</span>
                            </td>
                            <td>{classLabel(q.class)}</td>
                            <td className="num">
                              {q.attempts.length}/{q.enrolled}
                            </td>
                            <td className="num">{avgQ == null ? '—' : `${avgQ}%`}</td>
                            <td className="num">{q.attempts.length ? `${passed}/${q.attempts.length}` : '—'}</td>
                            <td className="num">{grade ? <span className="badge gold">{grade}</span> : '—'}</td>
                            <td className="num">
                              <Link to={`/results/${q.id}`} className="btn btn-secondary btn-sm" onClick={(e) => e.stopPropagation()}>
                                Open
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pager paging={paging} noun="assessments" />
              </>
            ) : (
              <Empty icon="chart" title="No published assessments yet" body="Publish a quiz or exam and students’ scores appear here.">
                <Link to="/quizzes/new" className="btn btn-primary">
                  Create quiz / exam
                </Link>
              </Empty>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function InstructorQuizResults() {
  const { id } = useParams();
  const quizzes = useData(fetchQuizzes);
  const q = quizzes.data?.find((x) => x.id === id);
  const roster = useData(() => (q ? fetchRoster(q.class_id) : Promise.resolve([])), [q?.class_id]);
  const [grading, setGrading] = useState<string | null>(null);
  const [releasing, setReleasing] = useState(false);
  const [releaseErr, setReleaseErr] = useState<string | null>(null);

  // Built before the early returns so the page hook below always runs.
  const attempts = q?.attempts ?? [];
  const students = roster.data ?? [];
  const byEmail = new Map(attempts.map((a) => [a.student_email.toLowerCase(), a]));
  const extra = attempts.filter((a) => !students.some((s) => s.email.toLowerCase() === a.student_email.toLowerCase()));
  const rows = [
    ...students.map((s) => ({ name: s.full_name || s.email, email: s.email, a: byEmail.get(s.email.toLowerCase()) })),
    ...extra.map((a) => ({ name: a.student_name, email: a.student_email, a })),
  ];
  const { shown: pageRows, paging } = usePaged(rows, id);

  if (quizzes.error) return <ErrorNote message={quizzes.error} />;
  if (!quizzes.data || !roster.data) return <Loading />;
  if (!q) return <Empty icon="chart" title="Assessment not found" body="It may have been deleted." />;

  const done = q.attempts;
  const avg = done.length ? Math.round(done.reduce((n, a) => n + pct(a), 0) / done.length) : null;
  const passed = done.filter((a) => pct(a) >= q.passing_score).length;

  const exportCsv = () =>
    downloadExcel({
      filename: `${q.title.replace(/[^\w-]+/g, '_')}_results`,
      title: `${q.title} · Results`,
      subtitle: `Passing score ${q.passing_score}%`,
      columns: ['Student', 'Email', 'Status', 'Score', 'Total', 'Percent', 'Result', 'Attempts', 'Submitted'],
      rows: rows.map((r) => [
        r.name,
        r.email,
        r.a ? (r.a.needs_grading ? 'Needs grading' : 'Submitted') : 'Not yet',
        r.a?.score ?? '',
        r.a?.total ?? '',
        r.a ? `${pct(r.a)}%` : '',
        r.a ? (pct(r.a) >= q.passing_score ? 'Passed' : 'Failed') : '',
        r.a ? `${r.a.attempts_used ?? 1}/${q.max_attempts ?? 1}` : '',
        r.a ? fmtDateTime(r.a.submitted_at) : '',
      ]),
    });
  const hidden = q.show_results === false;
  const released = !!q.results_released_at;
  const toggleRelease = async () => {
    setReleasing(true);
    setReleaseErr(null);
    try {
      await setResultsReleased(q.id, !released);
      await quizzes.refresh();
    } catch (e) {
      setReleaseErr(e instanceof Error ? e.message : String(e));
    } finally {
      setReleasing(false);
    }
  };

  return (
    <>
      <PageHeader
        title={q.title}
        subtitle={`${q.kind === 'exam' ? 'Exam' : 'Quiz'} · ${classLabel(q.class)} · passing ${q.passing_score}%`}
        actions={
          <>
            <Link to="/results" className="btn btn-secondary">
              <Icon name="arrowLeft" size={15} /> All results
            </Link>
            <button className="btn btn-secondary" onClick={exportCsv}>
              <Icon name="download" size={15} /> Export Excel
            </button>
            {hidden ? (
              <button className={`btn ${released ? 'btn-secondary' : 'btn-primary'}`} onClick={() => void toggleRelease()} disabled={releasing}>
                <Icon name={released ? 'x' : 'checkCircle'} size={15} /> {releasing ? 'Saving…' : released ? 'Hide results again' : 'Release results'}
              </button>
            ) : null}
          </>
        }
      />
      {releaseErr ? <ErrorNote message={releaseErr} /> : null}
      {hidden ? (
        <div className={`note${released ? '' : ' gold'}`}>
          <Icon name="info" />
          <div>
            {released
              ? `Results were released ${fmtDateTime(q.results_released_at)}. Students can see their scores.`
              : `Students can’t see their scores yet. Press “Release results” when you’re done checking; each student who answered gets a notification.`}
          </div>
        </div>
      ) : null}
      <div className="grid grid-4">
        <Tile label="Submitted" value={`${done.length}/${q.enrolled}`} sub={`${Math.max(0, q.enrolled - done.length)} not yet`} />
        <Tile label="Average score" value={avg == null ? '—' : `${avg}%`} />
        <Tile label="Passed" value={done.length ? `${passed}/${done.length}` : '—'} />
        <Tile label="Needs grading" value={fmtNum(done.filter((a) => a.needs_grading).length)} sub="Essays & answers you check" />
      </div>
      <div className="card">
        {rows.length ? (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Status</th>
                    <th className="num">Score</th>
                    <th className="num">%</th>
                    <th>Result</th>
                    {(q.max_attempts ?? 1) > 1 ? <th className="num">Attempts</th> : null}
                    <th>Submitted</th>
                    <th className="num" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => (
                    <tr key={r.email}>
                      <td>
                        <b>{r.name}</b>
                        <small style={{ display: 'block', color: 'var(--text-soft)' }}>{r.email}</small>
                      </td>
                      <td>{r.a ? r.a.needs_grading ? <span className="badge gold">Needs grading</span> : <span className="badge green">Submitted</span> : <span className="badge gray">Not yet</span>}</td>
                      <td className="num">{r.a ? `${r.a.score}/${r.a.total}` : '—'}</td>
                      <td className="num">{r.a ? `${pct(r.a)}%` : '—'}</td>
                      <td>{r.a ? pct(r.a) >= q.passing_score ? <span className="badge green">Passed</span> : <span className="badge red">Failed</span> : '—'}</td>
                      {(q.max_attempts ?? 1) > 1 ? <td className="num">{r.a ? `${r.a.attempts_used ?? 1}/${q.max_attempts}` : '—'}</td> : null}
                      <td style={{ whiteSpace: 'nowrap' }}>{r.a ? fmtDateTime(r.a.submitted_at) : '—'}</td>
                      <td className="num">
                        {r.a ? (
                          <button className={`btn btn-sm ${r.a.needs_grading ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setGrading(r.a!.id)}>
                            {r.a.needs_grading ? 'Grade' : 'View'}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager paging={paging} noun="students" />
          </>
        ) : (
          <Empty icon="users" title="No students enrolled" body="Add students to this class to see their results.">
            <Link to={`/classes?class=${q.class_id}`} className="btn btn-primary">Add students</Link>
          </Empty>
        )}
      </div>
      {grading ? (
        <GradeModal
          attemptId={grading}
          onClose={() => setGrading(null)}
          onSaved={async () => {
            setGrading(null);
            await quizzes.refresh();
          }}
        />
      ) : null}
    </>
  );
}

function responseText(q: KeyedQuestion, r: unknown): ReactNode {
  if (r == null || (typeof r === 'object' && !Object.keys(r as object).length)) return <i style={{ color: 'var(--muted)' }}>No answer</i>;
  const x = r as { choice?: number; value?: boolean; correction?: string; text?: string; items?: string[] };
  if (typeof x.choice === 'number') return q.choices[x.choice] ?? `Choice ${x.choice + 1}`;
  if (typeof x.value === 'boolean') return `${x.value ? 'True' : 'False'}${x.correction ? ` → “${x.correction}”` : ''}`;
  if (typeof x.text === 'string') return <span style={{ whiteSpace: 'pre-wrap' }}>{x.text}</span>;
  if (Array.isArray(x.items)) return x.items.filter(Boolean).join(', ') || <i style={{ color: 'var(--muted)' }}>No answer</i>;
  return JSON.stringify(r);
}

function keyText(q: KeyedQuestion): string {
  const a = q.answer ?? {};
  switch (q.type) {
    case 'multiple_choice':
      return q.correct_index != null ? q.choices[q.correct_index] ?? '' : '';
    case 'true_false':
      return a.value ? 'True' : 'False';
    case 'modified_true_false':
      return a.value ? 'True' : `False → ${(a.accepted ?? []).join(' / ')}`;
    case 'identification':
    case 'short_answer': {
      const accepted = (a.accepted ?? []).join(' / ');
      if (a.check === 'manual') return accepted ? `Checked by you · expected: ${accepted}` : 'Checked by you';
      return `${accepted} (${CHECK_METHODS.find((m) => m.value === (a.check ?? 'exact'))?.label ?? 'Exact match'})`;
    }
    case 'enumeration':
      return (a.items ?? []).map((i) => i.join(' / ')).join(', ');
    case 'essay':
      return a.guide ? `Guide: ${a.guide}` : 'Graded by you';
  }
}

function GradeModal({ attemptId, onClose, onSaved }: { attemptId: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const { data, error } = useData(() => fetchAttempt(attemptId), [attemptId]);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    const s: Record<string, number> = {};
    for (const it of data.attempt.item_scores ?? []) s[it.question_id] = it.points;
    setScores(s);
    setFeedback(data.attempt.feedback ?? '');
  }, [data]);

  // A quiz may give each student a random set of questions: show the ones this student got.
  const items = data?.attempt.item_scores ?? [];
  const shown = data ? (items.length ? data.questions.filter((q) => items.some((x) => x.question_id === q.id)) : data.questions) : [];
  const essays = shown.filter((q) => isManual(q.type, q.answer));
  const save = async () => {
    for (const q of essays) {
      const v = scores[q.id];
      if (v == null || Number.isNaN(v) || v < 0 || v > q.points) return setErr(`Give 0–${q.points} points for question ${q.position}.`);
    }
    setBusy(true);
    setErr(null);
    try {
      await gradeAttempt(attemptId, Object.fromEntries(essays.map((q) => [q.id, scores[q.id]])), feedback.trim());
      await onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={data ? data.attempt.student_name || data.attempt.student_email : 'Loading…'}
      sub={data ? `Score ${data.attempt.score}/${data.attempt.total} · submitted ${fmtDateTime(data.attempt.submitted_at)}` : undefined}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
          {essays.length ? (
            <button className="btn btn-primary" onClick={() => void save()} disabled={busy || !data}>
              {busy ? 'Saving…' : 'Save grade'}
            </button>
          ) : null}
        </>
      }>
      {error ? <ErrorNote message={error} /> : null}
      {!data ? (
        <Loading />
      ) : (
        <>
          {(data.attempt.attempts_used ?? 1) > 1 ? (
            <div className="note">
              <Icon name="info" />
              <div>
                Attempt {data.attempt.attempts_used} (the latest counts). Earlier:{' '}
                {(data.attempt.history ?? []).map((h) => `#${h.attempt} ${h.score}/${h.total}`).join(' · ')}
              </div>
            </div>
          ) : null}
          {shown.map((q) => {
            const item = data.attempt.item_scores?.find((x) => x.question_id === q.id);
            const r = data.attempt.responses?.[q.position - 1] ?? (data.attempt.answers?.[q.position - 1] != null ? { choice: data.attempt.answers[q.position - 1] } : null);
            return (
              <div key={q.id} className="q-card">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="q-label">
                    QUESTION {q.position} · {typeLabel(q.type).toUpperCase()}
                  </span>
                  {isManual(q.type, q.answer) ? (
                    <span className="row" style={{ gap: 6 }}>
                      <input
                        className="input"
                        type="number"
                        min={0}
                        max={q.points}
                        style={{ width: 80 }}
                        value={scores[q.id] ?? ''}
                        onChange={(e) => setScores({ ...scores, [q.id]: e.target.value === '' ? NaN : Number(e.target.value) })}
                        aria-label={`Points for question ${q.position}`}
                      />
                      / {q.points}
                    </span>
                  ) : (
                    <span className={`badge ${item && item.points >= item.max ? 'green' : item && item.points > 0 ? 'gold' : 'red'}`}>
                      {item ? `${item.points}/${item.max}` : `0/${q.points}`}
                    </span>
                  )}
                </div>
                <div className="q-text">{q.prompt}</div>
                <div>
                  <small style={{ color: 'var(--text-soft)' }}>Answer: </small>
                  {responseText(q, r)}
                </div>
                <small style={{ color: 'var(--text-soft)' }}>Key: {keyText(q)}</small>
              </div>
            );
          })}
          <Field label="Feedback to the student (optional)">
            <textarea className="textarea" value={feedback} onChange={(e) => setFeedback(e.target.value)} disabled={!essays.length} />
          </Field>
          {err ? <ErrorNote message={err} /> : null}
        </>
      )}
    </Modal>
  );
}
