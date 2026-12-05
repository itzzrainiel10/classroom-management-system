import { useEffect, useState } from 'react';

import { Icon } from './icons';
import { Pager, usePaged } from './pager';
import { Empty, ErrorNote, Loading, Modal } from './ui';
import { fmtDateTime } from '../services/format';
import { downloadExcel } from '../services/excel';
import { fetchSubmissions, reviewSubmission, submissionFileUrl, type Submission } from '../services/submissions';
import { fetchRoster, fmtSize, type Student } from '../services/teaching';

/** Who turned in an assignment, their files and notes, and a score / feedback for each. */
export function SubmissionsModal({ assignment, onClose }: { assignment: { id: string; class_id: string; title: string; due_at: string | null }; onClose: () => void }) {
  const [subs, setSubs] = useState<Submission[] | null>(null);
  const [roster, setRoster] = useState<Student[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<'in' | 'missing'>('in');

  const load = async () => {
    try {
      const [s, r] = await Promise.all([fetchSubmissions(assignment.id), fetchRoster(assignment.class_id)]);
      setSubs(s);
      setRoster(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignment.id]);

  const done = new Set((subs ?? []).map((s) => s.student_email.toLowerCase()));
  const missing = roster.filter((r) => !done.has(r.email.toLowerCase()));
  const past = !!assignment.due_at && Date.now() > new Date(assignment.due_at).getTime();
  const { shown: pageSubs, paging: subsPaging } = usePaged(subs ?? []);
  const { shown: pageMissing, paging: missingPaging } = usePaged(missing);

  const exportCsv = () =>
    downloadExcel({
      filename: `${assignment.title.replace(/[^\w-]+/g, '_')}_submissions`,
      title: `${assignment.title} · Submissions`,
      subtitle: `${subs?.length ?? 0} of ${roster.length} turned in · due ${fmtDateTime(assignment.due_at)}`,
      columns: ['Student', 'Email', 'Status', 'Turned in', 'Late', 'Files', 'Score', 'Feedback'],
      rows: [
        ...(subs ?? []).map((s) => [s.student_name, s.student_email, s.reviewed_at ? 'Reviewed' : 'Turned in', fmtDateTime(s.submitted_at), s.late ? 'Yes' : 'No', String(s.files.length), s.score ?? '', s.feedback]),
        ...missing.map((m) => [m.full_name, m.email, past ? 'Missing' : 'Not yet', '', '', '', '', '']),
      ],
    });

  return (
    <Modal
      title={`Submissions · ${assignment.title}`}
      sub={subs ? `${subs.length} of ${roster.length} turned in · due ${fmtDateTime(assignment.due_at)}` : undefined}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={exportCsv} disabled={!subs}>
            <Icon name="download" size={15} /> Export Excel
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </>
      }>
      {err ? <ErrorNote message={err} /> : null}
      {!subs && !err ? <Loading /> : null}
      {subs ? (
        <>
          <div className={`note${past ? ' gold' : ''}`} style={{ marginBottom: 12 }}>
            <Icon name={past ? 'clock' : 'checkCircle'} />
            <div>
              {past ? (
                <>
                  <b>Closed.</b> The deadline has passed, so students can no longer turn in or change their work. Use “Reopen” to move the deadline.
                </>
              ) : (
                <>
                  <b>Open for submissions</b> until {fmtDateTime(assignment.due_at)}.
                </>
              )}
            </div>
          </div>
          <div className="sub-stats">
            <div>
              <small>Turned in</small>
              <b>
                {subs.length}/{roster.length}
              </b>
            </div>
            <div>
              <small>Late</small>
              <b>{subs.filter((s) => s.late).length}</b>
            </div>
            <div>
              <small>Reviewed</small>
              <b>
                {subs.filter((s) => s.reviewed_at).length}/{subs.length}
              </b>
            </div>
          </div>
          <div className="view-toggle" style={{ marginBottom: 12 }}>
            <button type="button" className={tab === 'in' ? 'on' : ''} onClick={() => setTab('in')}>
              Turned in ({subs.length})
            </button>
            <button type="button" className={tab === 'missing' ? 'on' : ''} onClick={() => setTab('missing')}>
              {past ? 'Missing' : 'Not yet'} ({missing.length})
            </button>
          </div>
          {tab === 'in' ? (
            subs.length ? (
              <>
                {pageSubs.map((s) => <Row key={s.id} s={s} onSaved={load} />)}
                <Pager paging={subsPaging} noun="submissions" />
              </>
            ) : (
              <Empty icon="upload" title="Nothing turned in yet" body="Students turn in their work from the mobile app. You get a notification for each one." />
            )
          ) : missing.length ? (
            <div className="list">
              {pageMissing.map((m) => (
                <div key={m.id} className="list-item">
                  <div className="grow">
                    <b>{m.full_name || m.email}</b>
                    <small>{m.email}</small>
                  </div>
                  <span className={`badge ${past ? 'red' : 'gray'}`}>{past ? 'Missing' : 'Not yet'}</span>
                </div>
              ))}
              <Pager paging={missingPaging} noun="students" />
            </div>
          ) : (
            <Empty icon="checkCircle" title="Everyone turned it in" />
          )}
        </>
      ) : null}
    </Modal>
  );
}

function Row({ s, onSaved }: { s: Submission; onSaved: () => Promise<void> }) {
  const [score, setScore] = useState(s.score != null ? String(s.score) : '');
  const [feedback, setFeedback] = useState(s.feedback);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const n = score.trim() === '' ? null : Number(score);
    if (n != null && (!Number.isInteger(n) || n < 0 || n > 100)) return setErr('Give a whole number from 0 to 100, or leave the score empty.');
    setBusy(true);
    setErr(null);
    try {
      await reviewSubmission(s.id, n, feedback);
      await onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="q-card" style={{ marginBottom: 10 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <b>{s.student_name || s.student_email}</b>
          <small style={{ display: 'block', color: 'var(--text-soft)' }}>
            {fmtDateTime(s.submitted_at)}
            {s.late ? ' · late' : ''}
          </small>
        </div>
        {s.reviewed_at ? <span className="badge green">{s.score != null ? `${s.score}/100` : 'Reviewed'}</span> : <span className="badge gold">{s.late ? 'Late' : 'To review'}</span>}
      </div>
      {s.files.length ? (
        <div className="attach-list">
          {s.files.map((f) => (
            <button
              key={f.path}
              type="button"
              className="attach-chip link-chip"
              onClick={async () => {
                try {
                  window.open(await submissionFileUrl(f), '_blank', 'noopener');
                } catch (e) {
                  setErr(e instanceof Error ? e.message : String(e));
                }
              }}>
              <Icon name="download" size={13} /> {f.name} <small>{fmtSize(f.size)}</small>
            </button>
          ))}
        </div>
      ) : null}
      {s.note ? <div style={{ whiteSpace: 'pre-wrap' }}>“{s.note}”</div> : null}
      <div className="row row-wrap" style={{ alignItems: 'flex-start' }}>
        <label className="row" style={{ gap: 6 }}>
          <input className="input" style={{ width: 80 }} inputMode="numeric" value={score} onChange={(e) => setScore(e.target.value.replace(/[^\d]/g, '').slice(0, 3))} placeholder="Score" aria-label="Score out of 100" />
          <small>/ 100</small>
        </label>
        <textarea className="textarea" style={{ flex: 1, minWidth: 220, minHeight: 44 }} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Feedback for the student (optional)" maxLength={2000} />
        <button className="btn btn-primary btn-sm" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : s.reviewed_at ? 'Update' : 'Save review'}
        </button>
      </div>
      {err ? <ErrorNote message={err} /> : null}
    </div>
  );
}
