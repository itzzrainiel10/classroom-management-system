import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Icon } from '../components/icons';
import { CardHead, Empty, ErrorNote, Field, Loading, PageHeader, Success } from '../components/ui';
import { useData } from '../hooks/useData';
import { fmtDateTime } from '../services/format';
import {
  CHECK_METHODS,
  IMPORT_MAX_MB,
  IMPORT_TYPES,
  QUESTION_TYPES,
  alternatives,
  fetchMyClasses,
  fetchQuizForEdit,
  importFileProblem,
  importQuestions,
  isManual,
  saveQuiz,
  typeLabel,
  type CheckMethod,
  type ImportResult,
  type ImportedQuestion,
  type KeyedQuestion,
  type QuestionDraft,
  type QuestionType,
} from '../services/teaching';
import { toLocalInput } from './Teaching';

/*
 * Create / edit a quiz or exam in four steps:
 *   1. Add questions — upload a file and/or paste text (both optional), or start from scratch
 *   2. Review & edit — fix what the importer flagged, reorder, change types, points…
 *   3. Settings      — schedule, time limit, attempts, shuffling, when results show
 *   4. Publish       — final check, then save as draft or publish
 * Nothing is published until the instructor presses Publish in step 4.
 */

type EditQ = {
  uid: string;
  type: QuestionType;
  prompt: string;
  points: number;
  choices: string[];
  /** -1 = not chosen yet (e.g. the importer couldn't find it). */
  correct_index: number;
  truth: boolean | null;
  correction: string;
  accepted: string;
  items: string[];
  guide: string;
  check: CheckMethod;
  /** What the importer asks the instructor to check; cleared once the question is edited. */
  warnings: string[];
  source?: string;
};

const uid = () => crypto.randomUUID();
const blankQ = (type: QuestionType = 'multiple_choice'): EditQ => ({
  uid: uid(),
  type,
  prompt: '',
  points: type === 'essay' ? 5 : 1,
  choices: ['', '', '', ''],
  correct_index: 0,
  truth: true,
  correction: '',
  accepted: '',
  items: ['', '', ''],
  guide: '',
  check: type === 'short_answer' ? 'manual' : 'exact',
  warnings: [],
});

const joinAlts = (xs: string[] | undefined) => (xs ?? []).join(' / ');

function fromKeyed(q: KeyedQuestion): EditQ {
  const a = q.answer ?? {};
  return {
    ...blankQ(q.type),
    prompt: q.prompt,
    points: q.points || 1,
    choices: q.type === 'multiple_choice' ? q.choices : ['', '', '', ''],
    correct_index: q.correct_index ?? 0,
    truth: a.value ?? true,
    correction: q.type === 'modified_true_false' ? joinAlts(a.accepted) : '',
    accepted: q.type === 'identification' || q.type === 'short_answer' ? joinAlts(a.accepted) : '',
    items: q.type === 'enumeration' ? (a.items ?? []).map((alts) => alts.join(' / ')) : ['', '', ''],
    guide: a.guide ?? '',
    check: a.check ?? (q.type === 'short_answer' && !(a.accepted ?? []).length ? 'manual' : 'exact'),
  };
}

function fromImported(q: ImportedQuestion): EditQ {
  const a = q.answer ?? {};
  const choices = q.type === 'multiple_choice' ? (q.choices.length >= 2 ? q.choices : [...q.choices, '', ''].slice(0, 2)) : ['', '', '', ''];
  return {
    ...blankQ(q.type),
    prompt: q.prompt,
    points: q.points || 1,
    choices,
    correct_index: q.correct_index ?? -1,
    truth: typeof a.value === 'boolean' ? a.value : null,
    correction: q.type === 'modified_true_false' ? joinAlts(a.accepted) : '',
    accepted: q.type === 'identification' || q.type === 'short_answer' ? joinAlts(a.accepted) : '',
    items: q.type === 'enumeration' && a.items?.length ? a.items.map((alts) => alts.join(' / ')) : ['', '', ''],
    guide: a.guide ?? '',
    check: a.check ?? (q.type === 'short_answer' ? 'manual' : 'exact'),
    warnings: q.warnings ?? [],
    source: q.source,
  };
}

/** Editor state → payload for save_quiz, or what is still missing. */
function toDraft(q: EditQ, n: number): QuestionDraft | string {
  if (!q.prompt.trim()) return `Question ${n}: write the question.`;
  const base = { type: q.type, prompt: q.prompt.trim(), choices: [] as string[], points: Math.max(1, Math.min(100, Math.round(q.points) || 1)), correct_index: 0, answer: {} };
  switch (q.type) {
    case 'multiple_choice': {
      const filled = q.choices.map((c) => c.trim());
      const choices = filled.filter(Boolean);
      if (choices.length < 2) return `Question ${n}: add at least two choices.`;
      if (q.correct_index < 0 || !filled[q.correct_index]) return `Question ${n}: mark which choice is correct.`;
      if (new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) return `Question ${n}: two choices are the same.`;
      return { ...base, choices, correct_index: filled.slice(0, q.correct_index).filter(Boolean).length };
    }
    case 'true_false':
      if (q.truth == null) return `Question ${n}: mark it True or False.`;
      return { ...base, answer: { value: q.truth } };
    case 'modified_true_false':
      if (q.truth == null) return `Question ${n}: mark it True or False.`;
      if (!q.truth && !alternatives(q.correction).length) return `Question ${n}: give the word that makes the statement true.`;
      return { ...base, answer: { value: q.truth, accepted: q.truth ? [] : alternatives(q.correction) } };
    case 'identification':
    case 'short_answer':
      if (q.check !== 'manual' && !alternatives(q.accepted).length) return `Question ${n}: give the correct answer, or choose “I’ll check it myself”.`;
      return { ...base, answer: { accepted: alternatives(q.accepted), check: q.check } };
    case 'enumeration': {
      const items = q.items.map(alternatives).filter((x) => x.length);
      if (!items.length) return `Question ${n}: list the expected items.`;
      return { ...base, points: items.length, answer: { items } };
    }
    case 'essay':
      return { ...base, answer: { guide: q.guide.trim() } };
  }
}

const keyOf = (prompt: string) => prompt.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const pointsOf = (q: EditQ) => (q.type === 'enumeration' ? q.items.filter((x) => alternatives(x).length).length : Math.max(1, Math.round(q.points) || 1));
const STEPS = ['Add questions', 'Review & edit', 'Settings', 'Publish'] as const;

type Meta = {
  kind: 'quiz' | 'exam';
  /** Sections that take it. A new quiz can go to several: each section gets its own separate copy. */
  class_ids: string[];
  title: string;
  description: string;
  opens: string;
  due: string;
  time_limit_minutes: number;
  passing_score: number;
  question_count: string;
  max_attempts: number;
  shuffle_questions: boolean;
  shuffle_choices: boolean;
  show_results: boolean;
};

export function InstructorQuizEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = !id || id === 'new';
  const classes = useData(fetchMyClasses);
  const existing = useData(() => (isNew ? Promise.resolve(null) : fetchQuizForEdit(id!)), [id]);
  // One quiz id per section, kept for the whole visit so "Save as draft" then "Publish" updates the same copies.
  const quizIds = useRef<Record<string, string>>({});
  const quizIdFor = (classId: string) => (quizIds.current[classId] ??= !isNew && !Object.keys(quizIds.current).length ? id! : crypto.randomUUID());
  const [step, setStep] = useState(isNew ? 0 : 1);
  const [meta, setMeta] = useState<Meta>({
    kind: 'quiz',
    class_ids: [],
    title: '',
    description: '',
    opens: '',
    due: '',
    time_limit_minutes: 30,
    passing_score: 70,
    question_count: '',
    max_attempts: 1,
    shuffle_questions: false,
    shuffle_choices: false,
    show_results: true,
  });
  const [questions, setQuestions] = useState<EditQ[]>([]);
  const [loaded, setLoaded] = useState(isNew);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ status: 'draft' | 'published'; count: number } | null>(null);
  const [importNote, setImportNote] = useState<ImportResult | null>(null);

  useEffect(() => {
    if (isNew && classes.data?.length === 1 && !meta.class_ids.length) setMeta((m) => ({ ...m, class_ids: [classes.data![0].id] }));
  }, [isNew, classes.data, meta.class_ids.length]);
  useEffect(() => {
    const e = existing.data;
    if (!e?.quiz || loaded) return;
    const qz = e.quiz;
    quizIds.current = { [qz.class_id]: qz.id };
    setMeta({
      kind: qz.kind ?? 'quiz',
      class_ids: [qz.class_id],
      title: qz.title,
      description: qz.description,
      opens: toLocalInput(qz.opens_at ?? null),
      due: toLocalInput(qz.due_at),
      time_limit_minutes: qz.time_limit_minutes,
      passing_score: qz.passing_score,
      question_count: qz.question_count ? String(qz.question_count) : '',
      max_attempts: qz.max_attempts ?? 1,
      shuffle_questions: !!qz.shuffle_questions,
      shuffle_choices: !!qz.shuffle_choices,
      show_results: qz.show_results ?? true,
    });
    setQuestions(e.questions.map(fromKeyed));
    setLoaded(true);
  }, [existing.data, loaded]);

  const locked = !!existing.data?.answered;
  const drafts = useMemo(() => questions.map((q, i) => toDraft(q, i + 1)), [questions]);
  const duplicates = useMemo(() => {
    const first = new Map<string, number>();
    const dupOf = new Map<number, number>();
    questions.forEach((q, i) => {
      const k = keyOf(q.prompt);
      if (!k) return;
      if (first.has(k)) dupOf.set(i, first.get(k)!);
      else first.set(k, i);
    });
    return dupOf;
  }, [questions]);

  if (existing.error) return <ErrorNote message={existing.error} />;
  if (!isNew && existing.data && !existing.data.quiz) return <Empty icon="clipboard" title="Quiz not found" body="It may have been deleted." />;
  if (!loaded || !classes.data) return <Loading />;

  const word = meta.kind === 'exam' ? 'exam' : 'quiz';
  const totalPoints = questions.reduce((n, q) => n + pointsOf(q), 0);
  const questionProblems = locked
    ? []
    : [
        ...drafts.filter((d): d is string => typeof d === 'string'),
        ...[...duplicates.entries()].map(([i, j]) => `Question ${i + 1} is the same as question ${j + 1}.`),
      ];

  const settingsProblems = (() => {
    const p: string[] = [];
    if (!meta.class_ids.length) p.push('Choose at least one class / section.');
    if (!meta.title.trim()) p.push(`Give the ${word} a title.`);
    if (!(meta.time_limit_minutes >= 1 && meta.time_limit_minutes <= 600)) p.push('Time limit must be between 1 and 600 minutes.');
    if (!(meta.passing_score >= 0 && meta.passing_score <= 100)) p.push('Passing score must be between 0 and 100%.');
    if (meta.opens && meta.due && new Date(meta.opens) >= new Date(meta.due)) p.push(`The ${word} must open before its deadline.`);
    const n = meta.question_count.trim() ? Number(meta.question_count) : null;
    const count = locked ? existing.data?.questions.length ?? 0 : questions.length;
    if (n != null && (!Number.isInteger(n) || n < 1)) p.push('Questions per student must be a whole number (or empty for all).');
    if (n != null && n > count) p.push(`Questions per student (${n}) is more than the ${count} questions in this ${word}.`);
    return p;
  })();

  const save = async (status: 'draft' | 'published') => {
    if (!locked && !questions.length && status === 'published') return setErr('Add at least one question before publishing.');
    const problems = [...settingsProblems, ...(status === 'published' || questions.length ? questionProblems : [])];
    if (problems.length) {
      setErr(problems[0]);
      return;
    }
    setBusy(true);
    setErr(null);
    const sections = classes.data ?? [];
    const label = (cid: string) => {
      const c = sections.find((x) => x.id === cid);
      return c ? `${c.code} · ${c.section}` : 'a section';
    };
    const saved: string[] = [];
    try {
      // Separate copy per section: its own results, attempts and random order.
      for (const classId of meta.class_ids) {
        try {
          await saveOne(classId, status);
          saved.push(classId);
        } catch (e) {
          const why = e instanceof Error ? e.message : String(e);
          throw new Error(saved.length ? `Saved for ${saved.map(label).join(', ')}, but not for ${label(classId)}: ${why}` : meta.class_ids.length > 1 ? `${label(classId)}: ${why}` : why);
        }
      }
      setDone({ status, count: saved.length });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /** Saves this quiz for one section (its own copy, same questions and settings). */
  const saveOne = (classId: string, status: 'draft' | 'published') =>
    saveQuiz({
      id: quizIdFor(classId),
      class_id: classId,
      kind: meta.kind,
      title: meta.title.trim(),
      description: meta.description.trim(),
      due_at: meta.due ? new Date(meta.due).toISOString() : null,
      opens_at: meta.opens ? new Date(meta.opens).toISOString() : null,
      time_limit_minutes: meta.time_limit_minutes,
      passing_score: meta.passing_score,
      question_count: meta.question_count.trim() ? Number(meta.question_count) : null,
      max_attempts: meta.max_attempts,
      shuffle_questions: meta.shuffle_questions,
      shuffle_choices: meta.shuffle_choices,
      show_results: meta.show_results,
      status,
      questions: locked ? [] : (drafts as QuestionDraft[]),
    });

  const go = (s: number) => {
    setErr(null);
    setStep(Math.max(0, Math.min(STEPS.length - 1, s)));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const addImported = (res: ImportResult) => {
    setQuestions((qs) => [...qs.filter((q) => q.prompt.trim() || q.warnings.length), ...res.questions.map(fromImported)]);
    setImportNote(res);
    go(1);
  };

  return (
    <>
      <PageHeader
        title={isNew ? `Create ${word}` : `Edit ${word}`}
        subtitle={`${locked ? existing.data?.questions.length ?? 0 : questions.length} question${questions.length === 1 ? '' : 's'} · ${locked ? '—' : totalPoints} points`}
        actions={
          <>
            <Link to="/quizzes" className="btn btn-secondary">
              Cancel
            </Link>
            <button className="btn btn-secondary" onClick={() => void save('draft')} disabled={busy}>
              Save as draft
            </button>
          </>
        }
      />

      <nav className="stepper" aria-label={`${word} steps`}>
        {STEPS.map((label, i) => (
          <button key={label} type="button" className={`step${i === step ? ' on' : ''}${i < step ? ' past' : ''}`} onClick={() => go(i)} aria-current={i === step ? 'step' : undefined}>
            <span className="step-num">{i < step ? <Icon name="check" size={13} /> : i + 1}</span>
            <span className="step-label">{label}</span>
          </button>
        ))}
      </nav>

      {err ? <ErrorNote message={err} /> : null}

      {step === 0 ? (
        locked ? (
          <div className="note gold">
            <Icon name="info" />
            <div>Students have already answered this {word}, so its questions are locked. You can still change the settings.</div>
          </div>
        ) : (
          <ImportStep existing={questions.map((q) => q.prompt).filter((p) => p.trim())} onImported={addImported} onScratch={() => {
            if (!questions.length) setQuestions([blankQ()]);
            go(1);
          }} />
        )
      ) : null}

      {step === 1 ? (
        locked ? (
          <LockedQuestions word={word} questions={existing.data?.questions ?? []} />
        ) : (
          <ReviewStep
            questions={questions}
            setQuestions={setQuestions}
            drafts={drafts}
            duplicates={duplicates}
            importNote={importNote}
            onDismissNote={() => setImportNote(null)}
            onAddMore={() => go(0)}
          />
        )
      ) : null}

      {step === 2 ? <SettingsStep meta={meta} setMeta={setMeta} classes={classes.data} multiple={isNew} total={locked ? existing.data?.questions.length ?? 0 : questions.length} /> : null}

      {step === 3 ? (
        <PublishStep
          meta={meta}
          sections={classes.data.filter((c) => meta.class_ids.includes(c.id)).map((c) => `${c.code} · ${c.section}`)}
          questions={locked ? null : questions}
          lockedCount={existing.data?.questions.length ?? 0}
          totalPoints={totalPoints}
          problems={[...settingsProblems, ...questionProblems]}
          onFix={(p) => go(settingsProblems.includes(p) ? 2 : 1)}
          busy={busy}
          onSave={save}
          word={word}
        />
      ) : null}

      <div className="row step-nav">
        {step > 0 ? (
          <button className="btn btn-secondary" onClick={() => go(step - 1)}>
            <Icon name="arrowLeft" size={15} /> Back
          </button>
        ) : (
          <span />
        )}
        {step < STEPS.length - 1 ? (
          <button className="btn btn-primary" onClick={() => go(step + 1)} disabled={step === 0 && !questions.length && !locked}>
            Next: {STEPS[step + 1]} <Icon name="arrowRight" size={15} />
          </button>
        ) : null}
      </div>

      {done ? (
        <Success
          title={
            done.status === 'published'
              ? `${meta.kind === 'exam' ? 'Exam' : 'Quiz'} published${done.count > 1 ? ` to ${done.count} sections` : ''}`
              : done.count > 1
                ? `${done.count} drafts saved`
                : 'Draft saved'
          }
          body={
            (done.count > 1 ? 'Each section has its own copy, with its own results under Results. ' : '') +
            (done.status === 'published'
              ? meta.opens && new Date(meta.opens) > new Date()
                ? `Students can start it from ${fmtDateTime(new Date(meta.opens).toISOString())} in the mobile app.`
                : 'Enrolled students can now answer it in the mobile app. Watch the scores under Results.'
              : 'Students can’t see it until you publish it.')
          }
          onDone={() => navigate('/quizzes')}
        />
      ) : null}
    </>
  );
}

/* ---------- Step 1: upload and/or paste ---------- */

const PASTE_EXAMPLE = `1. What does HTML stand for?
A. Hyper Text Markup Language
B. High Text Machine Language
C. Home Tool Markup Language
Answer: A

2. True or False: CSS is used to style web pages.
Answer: True

3. The tag for the largest heading. (2 pts)
Answer: h1 / <h1>

4. [Essay] Explain responsive web design. (10 pts)`;

function ImportStep({ existing, onImported, onScratch }: { existing: string[]; onImported: (r: ImportResult) => void; onScratch: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [help, setHelp] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const pick = (f: File | undefined | null) => {
    if (!f) return;
    const problem = importFileProblem(f);
    setErr(problem);
    setFile(problem ? null : f);
  };

  const generate = async () => {
    if (!file && !text.trim()) return setErr('Choose a file or paste your questions first.');
    setBusy(true);
    setErr(null);
    try {
      const res = await importQuestions({ text, file, existing });
      if (!res.questions.length) {
        setErr(res.duplicates.length ? `All ${res.duplicates.length} question(s) are already in this quiz.` : res.warnings[0] ?? 'No questions were found.');
        return;
      }
      onImported(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="note">
        <Icon name="sparkle" />
        <div>
          Upload a file, paste your questions, or do both: everything found is combined into one {`quiz`}, and repeated questions are skipped. You review every question before anything is published.
        </div>
      </div>
      <div className="grid grid-2-even import-grid" style={{ alignItems: 'stretch' }}>
        <div className="card import-card">
          <CardHead title="Option A · Upload a file" sub="PDF, Word (.docx), Excel (.xlsx) or CSV — up to 10 MB" />
          <div className="card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
            <div
              className={`dropzone${drag ? ' drag' : ''}${file ? ' has-file' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => input.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                pick(e.dataTransfer.files?.[0]);
              }}>
              <Icon name={file ? 'file' : 'upload'} size={26} />
              {file ? (
                <>
                  <b>{file.name}</b>
                  <small>{(file.size / 1024).toFixed(0)} KB · click to choose another</small>
                </>
              ) : (
                <>
                  <b>Drop a file here or click to choose</b>
                  <small>Optional · max {IMPORT_MAX_MB} MB</small>
                </>
              )}
            </div>
            <input ref={input} type="file" accept={IMPORT_TYPES} hidden onChange={(e) => pick(e.target.files?.[0])} />
            {file ? (
              <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setFile(null)}>
                <Icon name="x" size={13} /> Remove file
              </button>
            ) : null}
            <small style={{ color: 'var(--text-soft)' }}>
              Spreadsheets: one question per row with columns like <b>Question</b>, <b>Type</b>, <b>Choice A</b>…<b>Choice D</b>, <b>Answer</b>, <b>Points</b>. Scanned PDFs (pictures) can’t be read.
            </small>
          </div>
        </div>

        <div className="card import-card">
          <CardHead title="Option B · Paste questions" sub="From Word, Google Docs, a text file…" right={<button type="button" className="btn btn-ghost btn-sm" onClick={() => setHelp((h) => !h)}>{help ? 'Hide formats' : 'Supported formats'}</button>} />
          <div className="card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }}>
            <textarea className="textarea paste-area" value={text} onChange={(e) => setText(e.target.value)} placeholder={PASTE_EXAMPLE} aria-label="Paste questions" spellCheck={false} />
            <small style={{ color: 'var(--text-soft)' }}>{text.trim() ? `${text.length.toLocaleString()} characters` : 'Optional'}</small>
            {help ? <FormatHelp /> : null}
          </div>
        </div>
      </div>
      {err ? <ErrorNote message={err} /> : null}
      <div className="row row-wrap" style={{ justifyContent: 'space-between' }}>
        <button type="button" className="btn btn-ghost" onClick={onScratch}>
          <Icon name="edit" size={15} /> Skip — write questions myself
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void generate()} disabled={busy || (!file && !text.trim())}>
          <Icon name="sparkle" size={15} /> {busy ? 'Reading questions…' : 'Generate questions'}
        </button>
      </div>
    </>
  );
}

function FormatHelp() {
  return (
    <div className="format-help">
      <b>The importer understands:</b>
      <ul>
        <li>Numbers: <code>1.</code> <code>1)</code> <code>Q1:</code> — or questions separated by blank lines</li>
        <li>Choices: <code>A.</code> <code>a)</code> <code>(b)</code>, one per line or on one line</li>
        <li>Correct choice: <code>Answer: B</code>, <code>*B. text</code>, <code>B. text (correct)</code>, or the choice in <b>bold</b> (Word)</li>
        <li>True/False: <code>Answer: True</code> / <code>T</code> / <code>Tama</code> / <code>Mali</code></li>
        <li>Type tags: <code>[Essay]</code> <code>(Short answer)</code> <code>(Identification)</code>, or section headings like <code>II. True or False</code></li>
        <li>Points: <code>(2 pts)</code> <code>[5 points]</code>, or “2 points each” in a section heading</li>
        <li>An <code>Answer Key</code> at the end: <code>1. A 2. B 3. True</code></li>
      </ul>
      <span>Anything it isn’t sure about is flagged for you in the next step.</span>
    </div>
  );
}

/* ---------- Step 2: review & edit ---------- */

function ReviewStep({
  questions,
  setQuestions,
  drafts,
  duplicates,
  importNote,
  onDismissNote,
  onAddMore,
}: {
  questions: EditQ[];
  setQuestions: (f: (qs: EditQ[]) => EditQ[]) => void;
  drafts: (QuestionDraft | string)[];
  duplicates: Map<number, number>;
  importNote: ImportResult | null;
  onDismissNote: () => void;
  onAddMore: () => void;
}) {
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [bulk, setBulk] = useState(1);
  const upd = (i: number, p: Partial<EditQ>) => setQuestions((qs) => qs.map((q, qi) => (qi === i ? { ...q, ...p, warnings: [] } : q)));
  const move = (i: number, d: number) =>
    setQuestions((qs) => {
      const j = i + d;
      if (j < 0 || j >= qs.length) return qs;
      const n = [...qs];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  const needsWork = (i: number) => typeof drafts[i] === 'string' || duplicates.has(i) || questions[i].warnings.length > 0;
  const issues = questions.filter((_, i) => needsWork(i)).length;
  const flagged = importNote ? importNote.questions.filter((q) => q.warnings.length).length : 0;

  return (
    <>
      {importNote ? (
        <div className="note" role="status">
          <Icon name="checkCircle" />
          <div style={{ flex: 1 }}>
            <b>
              {importNote.questions.length} question{importNote.questions.length === 1 ? '' : 's'} added
            </b>
            {importNote.sources.length > 1 ? ` (${importNote.sources.map((s) => `${s.questions} from ${s.name}`).join(', ')})` : ''}.
            {importNote.duplicates.length ? ` ${importNote.duplicates.length} repeated question${importNote.duplicates.length === 1 ? ' was' : 's were'} skipped.` : ''}
            {flagged ? ` ${flagged} need${flagged === 1 ? 's' : ''} your attention (marked below).` : ' Check them before publishing.'}
            {importNote.warnings.length ? (
              <ul className="note-list">
                {importNote.warnings.slice(0, 5).map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            ) : null}
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onDismissNote} aria-label="Dismiss">
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}

      <div className="card">
        <div className="card-pad row row-wrap q-tools">
          <span>
            <b>{questions.length}</b> question{questions.length === 1 ? '' : 's'} · <b>{questions.reduce((n, q) => n + pointsOf(q), 0)}</b> points
            {issues ? <span className="badge gold" style={{ marginLeft: 8 }}>{issues} to fix</span> : questions.length ? <span className="badge green" style={{ marginLeft: 8 }}>All ready</span> : null}
          </span>
          <span className="row row-wrap" style={{ gap: 8 }}>
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> Only show questions to fix
            </label>
            <span className="row" style={{ gap: 6 }}>
              <input className="input" type="number" min={1} max={100} value={bulk} onChange={(e) => setBulk(Number(e.target.value))} style={{ width: 70 }} aria-label="Points for every question" />
              <button className="btn btn-secondary btn-sm" onClick={() => setQuestions((qs) => qs.map((q) => (q.type === 'enumeration' ? q : { ...q, points: Math.max(1, Math.min(100, bulk || 1)) })))}>
                Set all points
              </button>
            </span>
            <button className="btn btn-secondary btn-sm" onClick={onAddMore}>
              <Icon name="upload" size={13} /> Import more
            </button>
          </span>
        </div>
      </div>

      {!questions.length ? (
        <div className="card">
          <Empty icon="clipboard" title="No questions yet" body="Add one below, or go back to upload a file or paste questions." />
        </div>
      ) : null}

      {questions.map((q, i) =>
        onlyIssues && !needsWork(i) ? null : (
          <QuestionCard
            key={q.uid}
            q={q}
            i={i}
            count={questions.length}
            problem={typeof drafts[i] === 'string' ? (drafts[i] as string).replace(/^Question \d+: /, '') : null}
            duplicateOf={duplicates.get(i)}
            onChange={(p) => upd(i, p)}
            onMove={(d) => move(i, d)}
            onDelete={() => setQuestions((qs) => qs.filter((_, qi) => qi !== i))}
          />
        ),
      )}

      <div className="card">
        <div className="card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <small style={{ color: 'var(--text-soft)' }}>Add a question</small>
          <div className="row row-wrap">
            {QUESTION_TYPES.map((t) => (
              <button key={t.type} className="btn btn-secondary btn-sm" onClick={() => setQuestions((qs) => [...qs, blankQ(t.type)])}>
                <Icon name="plus" size={13} /> {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function QuestionCard({
  q,
  i,
  count,
  problem,
  duplicateOf,
  onChange,
  onMove,
  onDelete,
}: {
  q: EditQ;
  i: number;
  count: number;
  problem: string | null;
  duplicateOf: number | undefined;
  onChange: (p: Partial<EditQ>) => void;
  onMove: (d: number) => void;
  onDelete: () => void;
}) {
  const changeType = (type: QuestionType) => {
    // Keep what still makes sense for the new type.
    const next: Partial<EditQ> = { type, check: type === 'short_answer' && !alternatives(q.accepted).length ? 'manual' : q.check === 'manual' && type === 'identification' && !alternatives(q.accepted).length ? 'exact' : q.check };
    if (type === 'essay' && q.points < 5) next.points = 5;
    if (type === 'multiple_choice' && q.choices.filter((c) => c.trim()).length < 2) next.choices = ['', '', '', ''];
    if ((type === 'true_false' || type === 'modified_true_false') && q.truth == null) next.truth = true;
    onChange(next);
  };
  const flagged = !!problem || duplicateOf != null || q.warnings.length > 0;
  return (
    <div className={`card q-edit${flagged ? ' flagged' : ''}`}>
      <CardHead
        title={`Question ${i + 1}`}
        sub={q.source}
        right={
          <div className="row" style={{ gap: 4 }}>
            <select className="select" style={{ width: 'auto' }} value={q.type} onChange={(e) => changeType(e.target.value as QuestionType)} aria-label={`Type of question ${i + 1}`}>
              {QUESTION_TYPES.map((t) => (
                <option key={t.type} value={t.type}>
                  {t.label}
                </option>
              ))}
            </select>
            <button className="btn btn-ghost btn-sm" disabled={i === 0} onClick={() => onMove(-1)} aria-label={`Move question ${i + 1} up`}>
              <Icon name="arrowUp" size={14} />
            </button>
            <button className="btn btn-ghost btn-sm" disabled={i === count - 1} onClick={() => onMove(1)} aria-label={`Move question ${i + 1} down`}>
              <Icon name="arrowDown" size={14} />
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onDelete} aria-label={`Delete question ${i + 1}`}>
              <Icon name="trash" size={14} />
            </button>
          </div>
        }
      />
      <div className="card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {flagged ? (
          <div className="note gold">
            <Icon name="alert" />
            <div>
              {duplicateOf != null ? <div>Same as question {duplicateOf + 1}. Delete one of them.</div> : null}
              {problem ? <div>{problem}</div> : null}
              {!problem && duplicateOf == null ? q.warnings.map((w) => <div key={w}>{w}</div>) : null}
            </div>
          </div>
        ) : null}
        <div className="form-grid" style={{ gridTemplateColumns: q.type === 'enumeration' ? '1fr' : '1fr 110px' }}>
          <Field label={q.type.includes('true_false') ? 'Statement' : 'Question'}>
            <textarea className="textarea" style={{ minHeight: 60 }} value={q.prompt} onChange={(e) => onChange({ prompt: e.target.value })} />
          </Field>
          {q.type !== 'enumeration' ? (
            <Field label="Points">
              <input className="input" type="number" min={1} max={100} value={q.points} onChange={(e) => onChange({ points: Number(e.target.value) })} />
            </Field>
          ) : null}
        </div>
        <QuestionAnswer q={q} idx={i} onChange={onChange} />
      </div>
    </div>
  );
}

function QuestionAnswer({ q, idx, onChange }: { q: EditQ; idx: number; onChange: (p: Partial<EditQ>) => void }) {
  const TrueFalse = (
    <Field label="Correct answer">
      <div className="view-toggle">
        {[true, false].map((v) => (
          <button key={String(v)} type="button" className={q.truth === v ? 'on' : ''} onClick={() => onChange({ truth: v })}>
            {v ? 'True' : 'False'}
          </button>
        ))}
      </div>
    </Field>
  );
  switch (q.type) {
    case 'multiple_choice':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <small style={{ color: 'var(--text-soft)' }}>Choices — select the correct one</small>
          {q.choices.map((c, ci) => (
            <div key={ci} className="row">
              <input type="radio" name={`correct-${q.uid}`} checked={q.correct_index === ci} onChange={() => onChange({ correct_index: ci })} aria-label={`Choice ${String.fromCharCode(65 + ci)} is correct`} />
              <input className="input" value={c} placeholder={`Choice ${String.fromCharCode(65 + ci)}`} onChange={(e) => onChange({ choices: q.choices.map((x, xi) => (xi === ci ? e.target.value : x)) })} />
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={q.choices.length <= 2}
                onClick={() =>
                  onChange({
                    choices: q.choices.filter((_, xi) => xi !== ci),
                    correct_index: q.correct_index === ci ? -1 : q.correct_index > ci ? q.correct_index - 1 : q.correct_index,
                  })
                }
                aria-label={`Remove choice ${String.fromCharCode(65 + ci)}`}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
          {q.choices.length < 8 ? (
            <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => onChange({ choices: [...q.choices, ''] })}>
              <Icon name="plus" size={13} /> Add choice
            </button>
          ) : null}
        </div>
      );
    case 'true_false':
      return TrueFalse;
    case 'modified_true_false':
      return (
        <div className="form-grid">
          {TrueFalse}
          {q.truth === false ? (
            <Field label="Word that makes it true" hint="Students who answer False must write this. Separate other accepted words with /.">
              <input className="input" value={q.correction} onChange={(e) => onChange({ correction: e.target.value })} />
            </Field>
          ) : null}
        </div>
      );
    case 'identification':
    case 'short_answer': {
      const method = CHECK_METHODS.find((m) => m.value === q.check) ?? CHECK_METHODS[0];
      return (
        <div className="form-grid">
          <Field label="How it is checked" hint={method.hint}>
            <select className="select" value={q.check} onChange={(e) => onChange({ check: e.target.value as CheckMethod })} aria-label={`Checking method for question ${idx + 1}`}>
              {CHECK_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={q.check === 'keywords' ? 'Keywords' : q.check === 'manual' ? 'Expected answer (optional — only you see it)' : 'Correct answer'}
            hint={q.check === 'keywords' ? 'Separate keywords with /. All of them must appear.' : 'Separate other accepted answers with /.'}>
            <input className="input" value={q.accepted} onChange={(e) => onChange({ accepted: e.target.value })} placeholder={q.check === 'keywords' ? 'e.g. metadata / browser' : 'e.g. HyperText Markup Language / HTML'} />
          </Field>
        </div>
      );
    }
    case 'enumeration':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <small style={{ color: 'var(--text-soft)' }}>Expected items — 1 point each. Separate other accepted spellings with /.</small>
          {q.items.map((it, ii) => (
            <div key={ii} className="row">
              <span style={{ width: 22, color: 'var(--muted)' }}>{ii + 1}.</span>
              <input className="input" value={it} onChange={(e) => onChange({ items: q.items.map((x, xi) => (xi === ii ? e.target.value : x)) })} />
              <button type="button" className="btn btn-ghost btn-sm" disabled={q.items.length <= 1} onClick={() => onChange({ items: q.items.filter((_, xi) => xi !== ii) })} aria-label="Remove item">
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => onChange({ items: [...q.items, ''] })}>
            <Icon name="plus" size={13} /> Add item
          </button>
        </div>
      );
    case 'essay':
      return (
        <Field label="Grading guide (only you see this)" hint="You give the points for essays under Results.">
          <textarea className="textarea" style={{ minHeight: 60 }} value={q.guide} onChange={(e) => onChange({ guide: e.target.value })} />
        </Field>
      );
  }
}

function LockedQuestions({ word, questions }: { word: string; questions: KeyedQuestion[] }) {
  return (
    <>
      <div className="note gold">
        <Icon name="info" />
        <div>Students have already answered this {word}, so its questions are locked. You can still change the settings and publish status.</div>
      </div>
      <div className="card">
        <div className="list">
          {questions.map((q) => (
            <div key={q.id} className="list-item">
              <span className="ic">{q.position}</span>
              <div className="grow">
                <b>{q.prompt}</b>
                <small>
                  {typeLabel(q.type)} · {q.points} pt{q.points === 1 ? '' : 's'}
                  {isManual(q.type, q.answer) ? ' · checked by you' : ''}
                </small>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/* ---------- Step 3: settings ---------- */

function SettingsStep({
  meta,
  setMeta,
  classes,
  multiple,
  total,
}: {
  meta: Meta;
  setMeta: (m: Meta) => void;
  classes: { id: string; code: string; title: string; section: string }[];
  /** New quizzes may go to several sections; an existing one stays with its section. */
  multiple: boolean;
  total: number;
}) {
  const set = (p: Partial<Meta>) => setMeta({ ...meta, ...p });
  const toggle = (cid: string) => set({ class_ids: meta.class_ids.includes(cid) ? meta.class_ids.filter((x) => x !== cid) : [...meta.class_ids, cid] });
  const all = classes.length > 0 && meta.class_ids.length === classes.length;
  return (
    <>
      <div className="card">
        <CardHead title="Details" />
        <div className="card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="form-grid">
            <Field label="Type">
              <div className="view-toggle">
                {(['quiz', 'exam'] as const).map((k) => (
                  <button key={k} type="button" className={meta.kind === k ? 'on' : ''} onClick={() => set({ kind: k })}>
                    {k === 'quiz' ? 'Quiz' : 'Exam'}
                  </button>
                ))}
              </div>
            </Field>
            {multiple ? null : (
              <Field label="Class" hint="A saved quiz stays with its section. To give it to another section, create a new quiz.">
                <input className="input" readOnly value={(() => {
                  const c = classes.find((x) => x.id === meta.class_ids[0]);
                  return c ? `${c.code} · ${c.title} (${c.section})` : '—';
                })()} />
              </Field>
            )}
          </div>
          {multiple ? (
            <div className="field">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span style={{ fontWeight: 600 }}>
                  Sections that take this {meta.kind === 'exam' ? 'exam' : 'quiz'}
                  {meta.class_ids.length ? ` · ${meta.class_ids.length} selected` : ''}
                </span>
                {classes.length > 1 ? (
                  <button type="button" className="link" onClick={() => set({ class_ids: all ? [] : classes.map((c) => c.id) })}>
                    {all ? 'Clear all' : 'Select all'}
                  </button>
                ) : null}
              </div>
              {!classes.length ? <small style={{ color: 'var(--text-soft)' }}>Your classes appear once the administrator schedules a subject for you.</small> : null}
              <div className="section-picks">
                {classes.map((c) => (
                  <label key={c.id} className={`check-row${meta.class_ids.includes(c.id) ? ' on' : ''}`}>
                    <input type="checkbox" checked={meta.class_ids.includes(c.id)} onChange={() => toggle(c.id)} />
                    <span>
                      <b>
                        {c.code} · {c.section}
                      </b>
                      <small>{c.title}</small>
                    </span>
                  </label>
                ))}
              </div>
              {meta.class_ids.length > 1 ? (
                <small style={{ color: 'var(--text-soft)' }}>
                  Each section gets its own separate copy: its own results, attempts and random order. Editing one later doesn’t change the others.
                </small>
              ) : null}
            </div>
          ) : null}
          <Field label="Title" required>
            <input className="input" value={meta.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Midterm Exam – HTML & CSS" />
          </Field>
          <Field label="Instructions (optional)">
            <textarea className="textarea" value={meta.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
        </div>
      </div>

      <div className="card">
        <CardHead title="Schedule & timing" />
        <div className="card-pad form-grid settings-grid">
          <Field label="Opens (optional)" hint="Students can’t see the questions before this.">
            <input className="input" type="datetime-local" value={meta.opens} onChange={(e) => set({ opens: e.target.value })} />
          </Field>
          <Field label="Deadline (optional)" hint="No new attempts after this; running ones end at the deadline.">
            <input className="input" type="datetime-local" value={meta.due} onChange={(e) => set({ due: e.target.value })} />
          </Field>
          <Field label="Time limit (minutes)" hint="Answers are submitted automatically when time runs out.">
            <input className="input" type="number" min={1} max={600} value={meta.time_limit_minutes} onChange={(e) => set({ time_limit_minutes: Number(e.target.value) })} />
          </Field>
          <Field label="Passing score (%)">
            <input className="input" type="number" min={0} max={100} value={meta.passing_score} onChange={(e) => set({ passing_score: Number(e.target.value) })} />
          </Field>
        </div>
      </div>

      <div className="card">
        <CardHead title="Questions & attempts" />
        <div className="card-pad form-grid settings-grid">
          <Field label="Questions per student" hint={`Leave empty to give all ${total}. A smaller number draws a random set for each student.`}>
            <input className="input" type="number" min={1} max={total || undefined} value={meta.question_count} onChange={(e) => set({ question_count: e.target.value })} placeholder={`All (${total})`} />
          </Field>
          <Field label="Attempts allowed" hint={meta.max_attempts > 1 ? 'The latest attempt counts.' : 'Students can submit once.'}>
            <select className="select" value={meta.max_attempts} onChange={(e) => set({ max_attempts: Number(e.target.value) })}>
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? '1 attempt' : `${n} attempts`}
                </option>
              ))}
            </select>
          </Field>
          <label className="check-row">
            <input type="checkbox" checked={meta.shuffle_questions} onChange={(e) => set({ shuffle_questions: e.target.checked })} />
            <span>
              <b>Shuffle question order</b>
              <small>Each student gets the questions in a different order.</small>
            </span>
          </label>
          <label className="check-row">
            <input type="checkbox" checked={meta.shuffle_choices} onChange={(e) => set({ shuffle_choices: e.target.checked })} />
            <span>
              <b>Shuffle answer choices</b>
              <small>Multiple-choice options appear in a different order for each student.</small>
            </span>
          </label>
        </div>
      </div>

      <div className="card">
        <CardHead title="Results" />
        <div className="card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label className="check-row">
            <input type="radio" name="show-results" checked={meta.show_results} onChange={() => set({ show_results: true })} />
            <span>
              <b>Show the score right after submitting</b>
              <small>Students see their score and which items they got right. Correct answers are never shown.</small>
            </span>
          </label>
          <label className="check-row">
            <input type="radio" name="show-results" checked={!meta.show_results} onChange={() => set({ show_results: false })} />
            <span>
              <b>Keep results hidden until I release them</b>
              <small>Students only see “submitted”. Release the results from the Results page when you’re ready.</small>
            </span>
          </label>
        </div>
      </div>
    </>
  );
}

/* ---------- Step 4: final check ---------- */

/** "1, 2, 3, 5" → "1–3, 5" */
function ranges(ns: number[]): string {
  const out: string[] = [];
  let start = ns[0];
  let prev = ns[0];
  for (const n of [...ns.slice(1), NaN]) {
    if (n === prev + 1) {
      prev = n;
      continue;
    }
    out.push(start === prev ? String(start) : `${start}–${prev}`);
    start = prev = n;
  }
  return out.join(', ');
}

/** Same problem on many questions → one line: "Questions 1–10, 12: mark which choice is correct." */
function groupProblems(problems: string[]): { text: string; first: string }[] {
  const groups = new Map<string, { nums: number[]; first: string }>();
  const plain: { text: string; first: string }[] = [];
  for (const p of problems) {
    const m = p.match(/^Question (\d+): (.+)$/);
    if (!m) {
      plain.push({ text: p, first: p });
      continue;
    }
    const g = groups.get(m[2]) ?? { nums: [], first: p };
    g.nums.push(Number(m[1]));
    groups.set(m[2], g);
  }
  return [
    ...plain,
    ...[...groups.entries()].map(([msg, g]) => ({ text: `${g.nums.length > 1 ? 'Questions' : 'Question'} ${ranges(g.nums)}: ${msg}`, first: g.first })),
  ];
}

function PublishStep({
  meta,
  sections,
  questions,
  lockedCount,
  totalPoints,
  problems,
  onFix,
  busy,
  onSave,
  word,
}: {
  meta: Meta;
  sections: string[];
  questions: EditQ[] | null;
  lockedCount: number;
  totalPoints: number;
  problems: string[];
  onFix: (p: string) => void;
  busy: boolean;
  onSave: (s: 'draft' | 'published') => void;
  word: string;
}) {
  const byType = questions
    ? QUESTION_TYPES.map((t) => ({ label: t.label, n: questions.filter((q) => q.type === t.type).length })).filter((x) => x.n)
    : [];
  const manual = questions ? questions.filter((q) => q.type === 'essay' || ((q.type === 'identification' || q.type === 'short_answer') && q.check === 'manual')).length : 0;
  const count = questions ? questions.length : lockedCount;
  const perStudent = meta.question_count.trim() ? Number(meta.question_count) : count;
  const rows: [string, string][] = [
    ['Title', meta.title || '—'],
    [sections.length > 1 ? `Sections (${sections.length})` : 'Section', sections.length ? `${sections.join(', ')}${sections.length > 1 ? ' — a separate copy for each' : ''}` : '—'],
    ['Questions', `${count}${perStudent < count ? ` (each student gets ${perStudent} at random)` : ''}${questions ? ` · ${totalPoints} points` : ''}`],
    ['Question types', byType.map((t) => `${t.n} ${t.label.toLowerCase()}`).join(', ') || '—'],
    ['Checked by you', manual ? `${manual} question${manual === 1 ? '' : 's'} (essays / manual)` : 'None — everything is checked automatically'],
    ['Opens', meta.opens ? fmtDateTime(new Date(meta.opens).toISOString()) : 'When published'],
    ['Deadline', meta.due ? fmtDateTime(new Date(meta.due).toISOString()) : 'None'],
    ['Time limit', `${meta.time_limit_minutes} minutes`],
    ['Passing score', `${meta.passing_score}%`],
    ['Attempts', meta.max_attempts === 1 ? '1' : `${meta.max_attempts} (latest counts)`],
    ['Order', [meta.shuffle_questions ? 'questions shuffled' : 'questions in order', meta.shuffle_choices ? 'choices shuffled' : 'choices in order'].join(', ')],
    ['Results', meta.show_results ? 'Shown right after submitting' : 'Hidden until you release them'],
  ];
  return (
    <>
      {problems.length ? (
        <div className="note red">
          <Icon name="alert" />
          <div style={{ flex: 1 }}>
            <b>Fix these before publishing:</b>
            <ul className="note-list">
              {groupProblems(problems).map((g) => (
                <li key={g.text}>
                  {g.text}{' '}
                  <button className="link" type="button" onClick={() => onFix(g.first)}>
                    Fix
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div className="note">
          <Icon name="checkCircle" />
          <div>Everything looks ready. Publishing makes the {word} visible to the enrolled students{meta.opens ? ' when it opens' : ' right away'}.</div>
        </div>
      )}
      <div className="card">
        <CardHead title="Summary" />
        <div className="table-wrap">
          <table>
            <tbody>
              {rows.map(([k, v]) => (
                <tr key={k}>
                  <th style={{ width: 180 }}>{k}</th>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="row row-wrap" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-secondary" onClick={() => onSave('draft')} disabled={busy}>
          Save as draft
        </button>
        <button className="btn btn-primary" onClick={() => onSave('published')} disabled={busy || problems.length > 0}>
          <Icon name="check" size={15} /> {busy ? 'Saving…' : sections.length > 1 ? `Publish to ${sections.length} sections` : `Publish ${word}`}
        </button>
      </div>
    </>
  );
}
