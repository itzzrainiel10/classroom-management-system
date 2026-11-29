import Ionicons from '@expo/vector-icons/Ionicons';
import { randomUUID } from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { defaultDue, DueDateField, MultiClassPicker, NumberField } from '@/components/pickers';
import { Button, Caption, Card, Empty, Field, H2, Label, Loading, Row, Screen, Segmented } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { useClasses } from '@/hooks/use-classes';
import {
  CHECK_METHODS,
  fetchQuizForEdit,
  importFileProblem,
  importQuestions,
  QUESTION_TYPES,
  saveQuizOp,
  type AnswerKey,
  type AssessmentKind,
  type CheckMethod,
  type DraftQuestion,
  type ImportFile,
  type ImportedQuestion,
  type ImportResult,
  type QuestionType,
  type QuizStatus,
} from '@/lib/data';
import { fmtDateTime } from '@/lib/format';
import { useOutbox } from '@/lib/outbox';

/*
 * Create / edit a quiz or exam (same features as the Instructor website):
 *   1. Questions — import from a file and/or pasted text (both optional), then review, fix, reorder
 *   2. Settings  — sections (a separate copy each), schedule, time, shuffling, results (questions per student and attempts are set on the website)
 *   3. Publish   — final check, then save as draft or publish
 */

/** Editor state for one question (all types share it; only the fields of the chosen type are used). */
type Q = {
  key: string;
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
  /** Identification / short answer: how the answer is checked. */
  check: CheckMethod;
  /** What the importer asks you to check; cleared once the question is edited. */
  warnings: string[];
  source?: string;
};
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const MAX_CHOICES = LETTERS.length;
const blank = (type: QuestionType = 'multiple_choice'): Q => ({
  key: randomUUID(),
  type,
  prompt: '',
  points: type === 'essay' ? 10 : 1,
  choices: ['', '', '', ''],
  correct_index: 0,
  truth: null,
  correction: '',
  accepted: '',
  items: ['', '', ''],
  guide: '',
  check: type === 'short_answer' ? 'manual' : 'exact',
  warnings: [],
});
/** "a / anchor" → ["a", "anchor"] */
const alternatives = (s: string) => s.split('/').map((x) => x.trim()).filter(Boolean);
const joinAlts = (xs: string[] | undefined) => (xs ?? []).join(' / ');

function fromImported(q: ImportedQuestion): Q {
  const a = q.answer ?? {};
  return {
    ...blank(q.type),
    prompt: q.prompt,
    points: q.points || 1,
    choices: q.type === 'multiple_choice' ? (q.choices.length >= 2 ? q.choices.slice(0, MAX_CHOICES) : [...q.choices, '', ''].slice(0, 2)) : ['', '', '', ''],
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

const PROMPT_HINT: Record<QuestionType, string> = {
  multiple_choice: 'What does HTML stand for?',
  true_false: 'CSS is used to style web pages.',
  modified_true_false: 'The <img> tag creates a hyperlink.',
  identification: 'What language adds interactivity to web pages?',
  short_answer: 'What is the purpose of the <head> element?',
  enumeration: 'Give the three layers of a web page.',
  essay: 'Explain responsive web design in your own words.',
};

/** Builds the answer key the server expects, or returns why the question isn't ready. */
function toDraft(q: Q, n: number): DraftQuestion | string {
  if (!q.prompt.trim()) return `Question ${n}: write the question.`;
  const base = { type: q.type, prompt: q.prompt.trim(), choices: [] as string[], points: q.points, correct_index: 0, answer: {} as AnswerKey };
  switch (q.type) {
    case 'multiple_choice': {
      const kept = q.choices.map((c, idx) => ({ c: c.trim(), idx })).filter((x) => x.c);
      if (kept.length < 2) return `Question ${n}: add at least two choices.`;
      if (!q.choices[q.correct_index]?.trim()) return `Question ${n}: mark which choice is correct.`;
      if (new Set(kept.map((x) => x.c.toLowerCase())).size !== kept.length) return `Question ${n}: two choices are the same.`;
      return { ...base, choices: kept.map((x) => x.c), correct_index: kept.findIndex((x) => x.idx === q.correct_index) };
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
      if (q.check !== 'manual' && !alternatives(q.accepted).length) return `Question ${n}: give the correct answer (or choose “I’ll check it”).`;
      return { ...base, answer: { accepted: alternatives(q.accepted), check: q.check } };
    case 'enumeration': {
      const items = q.items.map(alternatives).filter((a) => a.length);
      if (!items.length) return `Question ${n}: list the expected items.`;
      return { ...base, points: items.length, answer: { items } };
    }
    case 'essay':
      return { ...base, answer: { guide: q.guide.trim() } };
  }
}

const keyOf = (prompt: string) => prompt.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const pointsOf = (q: Q) => (q.type === 'enumeration' ? q.items.filter((x) => alternatives(x).length).length : q.points);

/** "Question 3: x", "Question 4: x" → "Questions 3–4: x" */
function groupProblems(problems: string[]) {
  const groups = new Map<string, number[]>();
  const plain: string[] = [];
  for (const p of problems) {
    const m = p.match(/^Question (\d+): (.+)$/);
    if (!m) plain.push(p);
    else groups.set(m[2], [...(groups.get(m[2]) ?? []), Number(m[1])]);
  }
  const ranges = (ns: number[]) => {
    const out: string[] = [];
    let s = ns[0];
    let p = ns[0];
    for (const n of [...ns.slice(1), NaN]) {
      if (n === p + 1) {
        p = n;
        continue;
      }
      out.push(s === p ? String(s) : `${s}–${p}`);
      s = p = n;
    }
    return out.join(', ');
  };
  return [...plain, ...[...groups.entries()].map(([msg, ns]) => `${ns.length > 1 ? 'Questions' : 'Question'} ${ranges(ns)}: ${msg}`)];
}

type Step = 'questions' | 'settings' | 'publish';

export default function CreateQuiz() {
  const params = useLocalSearchParams<{ classId?: string; id?: string }>();
  const editing = Boolean(params.id);
  const { data: classes } = useClasses();
  const { save } = useOutbox();
  // One quiz id per section for this visit, so "Save draft" then "Publish" updates the same copies.
  const quizIds = useRef<Record<string, string>>({});
  const quizIdFor = (classId: string) => (quizIds.current[classId] ??= params.id && !Object.keys(quizIds.current).length ? params.id : randomUUID());
  const [step, setStep] = useState<Step>('questions');
  const [kind, setKind] = useState<AssessmentKind>('quiz');
  const [classIds, setClassIds] = useState<string[]>(params.classId ? [params.classId] : []);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hasDue, setHasDue] = useState(true);
  const [due, setDue] = useState(defaultDue(7));
  const [opensLater, setOpensLater] = useState(false);
  const [opens, setOpens] = useState(() => new Date(Date.now() + 86_400_000).toISOString());
  const [timeLimit, setTimeLimit] = useState(30);
  const [passing, setPassing] = useState(70);
  const [perStudent, setPerStudent] = useState(0); // 0 = all questions; not shown on mobile, kept when editing
  const [attempts, setAttempts] = useState(1); // not shown on mobile, kept when editing
  const [shuffleQ, setShuffleQ] = useState(false);
  const [shuffleC, setShuffleC] = useState(false);
  const [showResults, setShowResults] = useState(true);
  const [questions, setQuestions] = useState<Q[]>([]);
  const [locked, setLocked] = useState(false);
  const [lockedCount, setLockedCount] = useState(0);
  const [loadingEdit, setLoadingEdit] = useState(editing);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<QuizStatus | null>(null);
  const [onlyIssues, setOnlyIssues] = useState(false);

  useEffect(() => {
    if (!params.id) return;
    fetchQuizForEdit(params.id)
      .then(({ quiz, questions: qs, answered }) => {
        if (!quiz) return;
        quizIds.current = { [quiz.class_id]: quiz.id };
        setKind(quiz.kind ?? 'quiz');
        setClassIds([quiz.class_id]);
        setTitle(quiz.title);
        setDescription(quiz.description);
        setHasDue(!!quiz.due_at);
        if (quiz.due_at) setDue(quiz.due_at);
        setOpensLater(!!quiz.opens_at);
        if (quiz.opens_at) setOpens(quiz.opens_at);
        setTimeLimit(quiz.time_limit_minutes);
        setPassing(quiz.passing_score);
        setPerStudent(quiz.question_count ?? 0);
        setAttempts(quiz.max_attempts ?? 1);
        setShuffleQ(!!quiz.shuffle_questions);
        setShuffleC(!!quiz.shuffle_choices);
        setShowResults(quiz.show_results ?? true);
        setLocked(answered);
        setLockedCount(qs.length);
        setQuestions(
          qs.map((q) => {
            const a: AnswerKey = q.answer ?? {};
            return {
              ...blank(q.type ?? 'multiple_choice'),
              key: q.id,
              prompt: q.prompt,
              points: q.points ?? 1,
              choices: q.choices.length >= 4 ? [...q.choices] : [...q.choices, '', '', '', ''].slice(0, 4),
              correct_index: q.correct_index ?? 0,
              truth: typeof a.value === 'boolean' ? a.value : null,
              correction: q.type === 'modified_true_false' ? joinAlts(a.accepted) : '',
              accepted: q.type === 'identification' || q.type === 'short_answer' ? joinAlts(a.accepted) : '',
              check: a.check ?? (q.type === 'short_answer' && !(a.accepted ?? []).length ? 'manual' : 'exact'),
              items: q.type === 'enumeration' ? (a.items ?? []).map((alts) => alts.join(' / ')) : ['', '', ''],
              guide: a.guide ?? '',
            };
          }),
        );
      })
      .catch(() => setError('You need to be online to edit an existing quiz.'))
      .finally(() => setLoadingEdit(false));
  }, [params.id]);

  useEffect(() => {
    if (!classIds.length && classes?.length === 1 && classes[0]) setClassIds([classes[0].id]);
  }, [classes, classIds.length]);

  const drafts = useMemo(() => questions.map((q, i) => toDraft(q, i + 1)), [questions]);
  const duplicates = useMemo(() => {
    const first = new Map<string, number>();
    const dup = new Map<number, number>();
    questions.forEach((q, i) => {
      const k = keyOf(q.prompt);
      if (!k) return;
      if (first.has(k)) dup.set(i, first.get(k)!);
      else first.set(k, i);
    });
    return dup;
  }, [questions]);

  const update = (i: number, patch: Partial<Q>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch, warnings: [] } : q)));
  const move = (i: number, d: number) =>
    setQuestions((qs) => {
      const j = i + d;
      if (j < 0 || j >= qs.length) return qs;
      const n = [...qs];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  const noun = kind === 'exam' ? 'exam' : 'quiz';
  const totalPoints = questions.reduce((n, q) => n + pointsOf(q), 0);
  const count = locked ? lockedCount : questions.length;
  const needsWork = (i: number) => typeof drafts[i] === 'string' || duplicates.has(i) || questions[i].warnings.length > 0;
  const issues = questions.filter((_, i) => needsWork(i)).length;
  const chosen = (classes ?? []).filter((c) => classIds.includes(c.id));
  const sectionLabel = (c: { code: string; section: string }) => [c.code, c.section].filter(Boolean).join(' · ');

  const questionProblems = locked
    ? []
    : [
        ...(questions.length ? [] : ['Add at least one question.']),
        ...drafts.filter((d): d is string => typeof d === 'string'),
        ...[...duplicates.entries()].map(([i, j]) => `Question ${i + 1}: same as question ${j + 1}.`),
      ];
  const settingsProblems = [
    ...(!classIds.length ? ['Choose at least one class / section.'] : []),
    ...(!title.trim() ? [`Give the ${noun} a title.`] : []),
    ...(opensLater && hasDue && new Date(opens) >= new Date(due) ? [`The ${noun} must open before its deadline.`] : []),
    ...(perStudent > count ? [`Questions per student (${perStudent}) is more than the ${count} questions.`] : []),
  ];
  const problems = [...settingsProblems, ...questionProblems];

  const submit = async (status: QuizStatus) => {
    const blocking = status === 'published' ? problems : [...settingsProblems, ...(questions.length ? questionProblems : [])];
    if (blocking.length) {
      setError(groupProblems(blocking)[0]);
      if (step !== 'publish') setStep(settingsProblems.length ? 'settings' : 'questions');
      return;
    }
    setError(null);
    setBusy(status);
    const body = {
      kind,
      title,
      description,
      due_at: hasDue ? due : null,
      opens_at: opensLater ? opens : null,
      time_limit_minutes: timeLimit,
      passing_score: passing,
      question_count: perStudent > 0 && perStudent < count ? perStudent : null,
      max_attempts: attempts,
      shuffle_questions: shuffleQ,
      shuffle_choices: shuffleC,
      show_results: showResults,
      status,
      questions: locked ? [] : (drafts as DraftQuestion[]),
    };
    // A separate copy per section: its own results, attempts and random order.
    for (const c of chosen) {
      const o = saveQuizOp({ ...body, id: quizIdFor(c.id), class_id: c.id });
      await save(o.op, chosen.length > 1 ? `${o.label} · ${sectionLabel(c)}` : o.label);
    }
    setBusy(null);
    router.back();
  };

  const confirmPublish = () => {
    if (chosen.length <= 1) return void submit('published');
    Alert.alert(`Publish to ${chosen.length} sections?`, `${chosen.map(sectionLabel).join('\n')}\n\nEach section gets its own separate copy and results.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Publish', onPress: () => void submit('published') },
    ]);
  };

  if (loadingEdit) return <Loading />;
  if (classes && classes.length === 0) {
    return (
      <Screen>
        <Empty icon="people-outline" title="No classes yet" body="Quizzes and exams belong to a class. Your classes appear once the administrator schedules a subject for you." />
      </Screen>
    );
  }

  const steps: { label: string; value: Step }[] = [
    { label: 'Questions', value: 'questions' },
    { label: 'Settings', value: 'settings' },
    { label: 'Publish', value: 'publish' },
  ];
  const next = step === 'questions' ? 'settings' : 'publish';
  const prev = step === 'publish' ? 'settings' : 'questions';

  return (
    <Screen
      footer={
        step === 'publish' ? (
          <Row>
            <Button title="Save draft" variant="secondary" style={{ flex: 1 }} loading={busy === 'draft'} onPress={() => submit('draft')} />
            <Button
              title={chosen.length > 1 ? `Publish · ${chosen.length} sections` : `Publish ${noun}`}
              style={{ flex: 2 }}
              loading={busy === 'published'}
              disabled={problems.length > 0}
              onPress={confirmPublish}
            />
          </Row>
        ) : (
          <Row>
            {step !== 'questions' ? <Button title="Back" variant="secondary" style={{ flex: 1 }} onPress={() => setStep(prev)} /> : null}
            <Button title={step === 'questions' ? 'Next: Settings' : 'Next: Publish'} iconRight="arrow-forward" style={{ flex: 2 }} onPress={() => setStep(next)} />
          </Row>
        )
      }>
      <Stack.Screen options={{ title: editing ? `Edit ${noun}` : `Create ${noun}` }} />
      <Segmented options={steps} value={step} onChange={setStep} />
      {error ? <Caption style={{ color: colors.danger }}>{error}</Caption> : null}

      {step === 'questions' ? (
        locked ? (
          <Card tone="gold" style={{ gap: 4 }}>
            <Label>Questions locked</Label>
            <Caption style={{ color: colors.text }}>
              Students have already answered this {noun}, so its {lockedCount} questions can’t change. You can still change the settings.
            </Caption>
          </Card>
        ) : (
          <>
            <ImportCard existing={questions.map((q) => q.prompt).filter((p) => p.trim())} onImported={(res) => setQuestions((qs) => [...qs.filter((q) => q.prompt.trim() || q.warnings.length), ...res.questions.map(fromImported)])} />

            <Row style={{ justifyContent: 'space-between' }}>
              <Label>
                Questions ({questions.length}) · {totalPoints} pt{totalPoints === 1 ? '' : 's'}
              </Label>
              {issues ? (
                <Pressable onPress={() => setOnlyIssues((v) => !v)} hitSlop={8} accessibilityRole="button">
                  <Text style={styles.link}>{onlyIssues ? 'Show all' : `${issues} to fix`}</Text>
                </Pressable>
              ) : questions.length ? (
                <Text style={[styles.link, { color: colors.primary }]}>All ready</Text>
              ) : null}
            </Row>
            {!questions.length ? <Caption>Import questions above, or add them one by one below.</Caption> : null}

            {questions.map((q, i) =>
              onlyIssues && !needsWork(i) ? null : (
                <QuestionCard
                  key={q.key}
                  q={q}
                  i={i}
                  count={questions.length}
                  problem={typeof drafts[i] === 'string' ? (drafts[i] as string).replace(/^Question \d+: /, '') : null}
                  duplicateOf={duplicates.get(i)}
                  onChange={(p) => update(i, p)}
                  onMove={(d) => move(i, d)}
                  onDelete={() => setQuestions((qs) => qs.filter((_, j) => j !== i))}
                />
              ),
            )}
            <Button title="Add question" icon="add" variant="secondary" onPress={() => setQuestions((qs) => [...qs, blank(qs[qs.length - 1]?.type)])} />
            <Caption>New questions use the same type as the last one; change it with the chips above each question.</Caption>
          </>
        )
      ) : null}

      {step === 'settings' ? (
        <>
          <Segmented
            options={[
              { label: 'Quiz', value: 'quiz' },
              { label: 'Exam', value: 'exam' },
            ]}
            value={kind}
            onChange={setKind}
          />
          {classes ? (
            editing ? (
              <Card style={{ gap: 4 }}>
                <Label>Class / Section</Label>
                <H2>{chosen[0] ? sectionLabel(chosen[0]) : '—'}</H2>
                <Caption>A saved {noun} stays with its section. To give it to another section, create a new one.</Caption>
              </Card>
            ) : (
              <>
                <MultiClassPicker classes={classes} value={classIds} onChange={setClassIds} />
                {classIds.length > 1 ? <Caption>Each section gets its own separate copy: its own results, attempts and random order.</Caption> : null}
              </>
            )
          ) : (
            <Loading />
          )}
          <Field label={kind === 'exam' ? 'Exam title' : 'Quiz title'} value={title} onChangeText={setTitle} placeholder={kind === 'exam' ? 'Midterm Examination' : 'HTML Basics'} />
          <Field label="Instructions" value={description} onChangeText={setDescription} placeholder="Read each item carefully." multiline />

          <Card style={{ gap: 12 }}>
            <Label>Schedule & timing</Label>
            <Toggle label="Opens later" hint="Students can’t see the questions before this." value={opensLater} onChange={setOpensLater} />
            {opensLater ? <DueDateField label="Opens" value={opens} onChange={setOpens} /> : null}
            <Toggle label="Has a deadline" hint="No new attempts after it; running ones end at the deadline." value={hasDue} onChange={setHasDue} />
            {hasDue ? <DueDateField value={due} onChange={setDue} /> : null}
            <Row style={{ gap: 10 }}>
              <NumberField label="Time limit" value={timeLimit} onChange={setTimeLimit} step={5} min={5} max={240} suffix=" min" />
              <NumberField label="Passing score" value={passing} onChange={setPassing} step={5} min={0} max={100} suffix="%" />
            </Row>
          </Card>

          <Card style={{ gap: 12 }}>
            <Label>Order</Label>
            <Toggle label="Shuffle question order" value={shuffleQ} onChange={setShuffleQ} />
            <Toggle label="Shuffle answer choices" value={shuffleC} onChange={setShuffleC} />
          </Card>

          <Card style={{ gap: 10 }}>
            <Label>Results</Label>
            <Segmented
              options={[
                { label: 'Show right away', value: 'now' },
                { label: 'When I release', value: 'later' },
              ]}
              value={showResults ? 'now' : 'later'}
              onChange={(v) => setShowResults(v === 'now')}
            />
            <Caption>
              {showResults
                ? 'Students see their score right after submitting. Correct answers are never shown.'
                : 'Students only see “submitted”. Release the results from the quiz’s results screen when you’re ready.'}
            </Caption>
          </Card>
        </>
      ) : null}

      {step === 'publish' ? (
        <>
          {problems.length ? (
            <Card tone="gold" style={{ gap: 6 }}>
              <Label>Fix these before publishing</Label>
              {groupProblems(problems).map((p) => (
                <Pressable key={p} onPress={() => setStep(settingsProblems.includes(p) ? 'settings' : 'questions')} accessibilityRole="button">
                  <Row style={{ gap: 6, alignItems: 'flex-start' }}>
                    <Ionicons name="alert-circle" size={16} color={colors.goldInk} />
                    <Caption style={{ flex: 1, color: colors.text }}>{p}</Caption>
                    <Text style={styles.link}>Fix</Text>
                  </Row>
                </Pressable>
              ))}
            </Card>
          ) : (
            <Card tone="soft">
              <Caption style={{ color: colors.text }}>
                Everything looks ready. Publishing makes the {noun} visible to the students{opensLater ? ' when it opens' : ' right away'}.
              </Caption>
            </Card>
          )}
          <Card style={{ gap: 2 }}>
            {[
              ['Title', title || '—'],
              [chosen.length > 1 ? `Sections (${chosen.length})` : 'Section', chosen.map(sectionLabel).join(', ') || '—'],
              ['Questions', `${count}${perStudent > 0 && perStudent < count ? ` · ${perStudent} per student` : ''}${locked ? '' : ` · ${totalPoints} pts`}`],
              ['Opens', opensLater ? fmtDateTime(opens) : 'When published'],
              ['Deadline', hasDue ? fmtDateTime(due) : 'None'],
              ['Time limit', `${timeLimit} min`],
              ['Passing', `${passing}%`],
              ['Order', `${shuffleQ ? 'Shuffled' : 'In order'} · choices ${shuffleC ? 'shuffled' : 'in order'}`],
              ['Results', showResults ? 'Right away' : 'When you release them'],
            ].map(([k, v]) => (
              <Row key={k} style={styles.sumRow}>
                <Caption style={{ width: 110 }}>{k}</Caption>
                <Text style={styles.sumValue}>{v}</Text>
              </Row>
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row style={{ gap: 10 }}>
      <View style={{ flex: 1 }}>
        <Text style={styles.small}>{label}</Text>
        {hint ? <Caption>{hint}</Caption> : null}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.primary, false: colors.line }} thumbColor={colors.card} accessibilityLabel={label} />
    </Row>
  );
}

/** Import from a file (PDF, DOCX, XLSX, CSV) and/or pasted text — both optional, combined, duplicates skipped. */
function ImportCard({ existing, onImported }: { existing: string[]; onImported: (r: ImportResult) => void }) {
  const [file, setFile] = useState<ImportFile | null>(null);
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const pick = async () => {
    const res = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      type: ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv', 'text/comma-separated-values', '*/*'],
    });
    if (res.canceled || !res.assets[0]) return;
    const a = res.assets[0];
    const f = { uri: a.uri, name: a.name, size: a.size, mimeType: a.mimeType };
    const problem = importFileProblem(f);
    setMsg(problem ? { text: problem, ok: false } : null);
    setFile(problem ? null : f);
  };

  const generate = async () => {
    if (!file && !text.trim()) return setMsg({ text: 'Choose a file or paste your questions first.', ok: false });
    setBusy(true);
    setMsg(null);
    try {
      const res = await importQuestions({ text, file, existing });
      if (!res.questions.length) {
        setMsg({ text: res.duplicates.length ? `All ${res.duplicates.length} question(s) are already in this quiz.` : res.warnings[0] ?? 'No questions were found.', ok: false });
        return;
      }
      onImported(res);
      const flagged = res.questions.filter((q) => q.warnings.length).length;
      setMsg({
        text: `${res.questions.length} question${res.questions.length === 1 ? '' : 's'} added.${res.duplicates.length ? ` ${res.duplicates.length} repeated skipped.` : ''}${flagged ? ` ${flagged} need${flagged === 1 ? 's' : ''} your attention (marked below).` : ' Check them before publishing.'}`,
        ok: true,
      });
      setFile(null);
      setText('');
      setPaste(false);
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Could not read the questions.', ok: false });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ gap: 10 }}>
      <Row style={{ gap: 8 }}>
        <Ionicons name="sparkles-outline" size={18} color={colors.primary} />
        <H2 style={{ flex: 1 }}>Add questions</H2>
      </Row>
      <Caption>Upload a file, paste questions, or both. Everything is combined, repeated questions are skipped, and you review each one before publishing.</Caption>
      <Row style={{ gap: 10 }}>
        <Pressable onPress={pick} style={[styles.method, file && styles.methodOn]} accessibilityRole="button" accessibilityLabel="Upload a file">
          <Ionicons name={file ? 'document-text' : 'cloud-upload-outline'} size={22} color={colors.primary} />
          <Text style={styles.methodTitle} numberOfLines={1}>
            {file ? file.name : 'Upload file'}
          </Text>
          <Caption>{file ? 'Tap to change' : 'PDF · DOCX · XLSX · CSV'}</Caption>
        </Pressable>
        <Pressable onPress={() => setPaste((v) => !v)} style={[styles.method, (paste || !!text.trim()) && styles.methodOn]} accessibilityRole="button" accessibilityLabel="Paste questions">
          <Ionicons name="clipboard-outline" size={22} color={colors.primary} />
          <Text style={styles.methodTitle}>Paste questions</Text>
          <Caption>{text.trim() ? `${text.length} characters` : 'From Docs, Word…'}</Caption>
        </Pressable>
      </Row>
      {file ? <Button title="Remove file" icon="close" variant="ghost" small onPress={() => setFile(null)} /> : null}
      {paste ? (
        <TextInput
          value={text}
          onChangeText={setText}
          multiline
          placeholder={'1. What does HTML stand for?\nA. Hyper Text Markup Language\nB. Home Tool Markup Language\nAnswer: A\n\n2. True or False: CSS styles pages.\nAnswer: True'}
          placeholderTextColor={colors.muted}
          style={styles.paste}
          autoCapitalize="none"
          autoCorrect={false}
        />
      ) : null}
      {paste ? (
        <Caption>
          Understands numbers (1. / 1) / Q1:), choices (A. / a)), “Answer: B”, *B., [Essay], (2 pts), section headings like “II. True or False”, and an Answer Key at the end.
        </Caption>
      ) : null}
      <Button title={busy ? 'Reading questions…' : 'Generate questions'} icon="sparkles" loading={busy} disabled={!file && !text.trim()} onPress={generate} />
      {msg ? <Caption style={{ color: msg.ok ? colors.primary : colors.danger }}>{msg.text}</Caption> : null}
    </Card>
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
  q: Q;
  i: number;
  count: number;
  problem: string | null;
  duplicateOf: number | undefined;
  onChange: (p: Partial<Q>) => void;
  onMove: (d: number) => void;
  onDelete: () => void;
}) {
  const flagged = !!problem || duplicateOf != null || q.warnings.length > 0;
  return (
    <Card style={[{ gap: 12 }, flagged && styles.flagged]}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={styles.qLabel}>
          QUESTION {i + 1} · {QUESTION_TYPES.find((t) => t.type === q.type)?.label.toUpperCase()}
        </Text>
        <Row style={{ gap: 14 }}>
          <Pressable onPress={() => onMove(-1)} disabled={i === 0} hitSlop={8} accessibilityLabel={`Move question ${i + 1} up`}>
            <Ionicons name="arrow-up" size={18} color={i === 0 ? colors.line : colors.muted} />
          </Pressable>
          <Pressable onPress={() => onMove(1)} disabled={i === count - 1} hitSlop={8} accessibilityLabel={`Move question ${i + 1} down`}>
            <Ionicons name="arrow-down" size={18} color={i === count - 1 ? colors.line : colors.muted} />
          </Pressable>
          <Pressable onPress={onDelete} hitSlop={8} accessibilityLabel={`Remove question ${i + 1}`}>
            <Ionicons name="trash-outline" size={18} color={colors.muted} />
          </Pressable>
        </Row>
      </Row>
      {q.source ? <Caption>{q.source}</Caption> : null}
      {flagged ? (
        <View style={styles.flagNote}>
          <Ionicons name="alert-circle" size={16} color={colors.goldInk} />
          <View style={{ flex: 1 }}>
            {duplicateOf != null ? <Caption style={{ color: colors.text }}>Same as question {duplicateOf + 1}. Delete one of them.</Caption> : null}
            {problem ? <Caption style={{ color: colors.text }}>{problem}</Caption> : null}
            {!problem && duplicateOf == null ? q.warnings.map((w) => <Caption key={w} style={{ color: colors.text }}>{w}</Caption>) : null}
          </View>
        </View>
      ) : null}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {QUESTION_TYPES.map((t) => {
          const on = q.type === t.type;
          return (
            <Pressable
              key={t.type}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() =>
                onChange({
                  type: t.type,
                  points: t.type === 'essay' && q.points < 5 ? 10 : t.type !== 'essay' && q.type === 'essay' ? 1 : q.points,
                  check: t.type === 'short_answer' && !alternatives(q.accepted).length ? 'manual' : t.type === 'identification' && q.check === 'manual' && !alternatives(q.accepted).length ? 'exact' : q.check,
                  choices: t.type === 'multiple_choice' && q.choices.filter((c) => c.trim()).length < 2 ? ['', '', '', ''] : q.choices,
                })
              }
              style={[styles.chip, on && styles.chipOn]}>
              <Text style={[styles.chipText, on && { color: colors.onPrimary }]}>{t.short}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <TextInput value={q.prompt} onChangeText={(t) => onChange({ prompt: t })} placeholder={PROMPT_HINT[q.type]} placeholderTextColor={colors.muted} multiline style={styles.prompt} />

      {q.type === 'multiple_choice' ? (
        <>
          {q.choices.map((c, ci) => {
            const correct = q.correct_index === ci;
            return (
              <View key={ci} style={[styles.choice, correct && styles.choiceCorrect]}>
                <Pressable onPress={() => onChange({ correct_index: ci })} accessibilityLabel={`Mark ${LETTERS[ci]} as correct`} hitSlop={6} style={[styles.letter, correct && styles.letterCorrect]}>
                  <Text style={[styles.letterText, correct && { color: colors.onPrimary }]}>{LETTERS[ci]}</Text>
                </Pressable>
                <TextInput
                  value={c}
                  onChangeText={(t) => onChange({ choices: q.choices.map((x, xi) => (xi === ci ? t : x)) })}
                  placeholder={`Choice ${LETTERS[ci]}`}
                  placeholderTextColor={colors.muted}
                  style={styles.choiceInput}
                />
                {correct ? <Ionicons name="checkmark-circle" size={20} color={colors.primary} /> : null}
                {q.choices.length > 2 ? (
                  <Pressable
                    onPress={() => onChange({ choices: q.choices.filter((_, xi) => xi !== ci), correct_index: correct ? -1 : q.correct_index > ci ? q.correct_index - 1 : q.correct_index })}
                    hitSlop={8}
                    accessibilityLabel={`Remove choice ${LETTERS[ci]}`}>
                    <Ionicons name="close" size={18} color={colors.muted} />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
          {q.choices.length < MAX_CHOICES ? <Button title="Add choice" icon="add" variant="ghost" small onPress={() => onChange({ choices: [...q.choices, ''] })} /> : null}
          <Caption>Tap a letter to mark the correct answer. Empty choices are left out.</Caption>
        </>
      ) : null}

      {q.type === 'true_false' || q.type === 'modified_true_false' ? (
        <>
          <Text style={styles.small}>Correct answer</Text>
          <Row style={{ gap: 10 }}>
            {[true, false].map((v) => {
              const on = q.truth === v;
              return (
                <Pressable key={String(v)} onPress={() => onChange({ truth: v })} style={[styles.tf, on && styles.choiceCorrect]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
                  <Ionicons name={v ? 'checkmark-circle' : 'close-circle'} size={20} color={on ? colors.primary : colors.muted} />
                  <Text style={[styles.tfText, on && { color: colors.primary }]}>{v ? 'True' : 'False'}</Text>
                </Pressable>
              );
            })}
          </Row>
          {q.type === 'modified_true_false' ? (
            q.truth === false ? (
              <Field
                label="Word that makes the statement true"
                value={q.correction}
                onChangeText={(t) => onChange({ correction: t })}
                placeholder="e.g. <a> / anchor"
                hint="Students who answer False must write this. Separate other accepted words with /."
              />
            ) : (
              <Caption>If the statement is False, students must also write the word that makes it true.</Caption>
            )
          ) : null}
        </>
      ) : null}

      {q.type === 'identification' || q.type === 'short_answer' ? (
        <>
          <Text style={styles.small}>How it is checked</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {CHECK_METHODS.map((m) => {
              const on = q.check === m.value;
              return (
                <Pressable key={m.value} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => onChange({ check: m.value })} style={[styles.chip, on && styles.chipOn]}>
                  <Text style={[styles.chipText, on && { color: colors.onPrimary }]}>{m.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Caption>{CHECK_METHODS.find((m) => m.value === q.check)?.hint}</Caption>
          <Field
            label={q.check === 'keywords' ? 'Keywords' : q.check === 'manual' ? 'Expected answer (optional, only you see it)' : 'Correct answer'}
            value={q.accepted}
            onChangeText={(t) => onChange({ accepted: t })}
            placeholder={q.check === 'keywords' ? 'e.g. metadata / browser' : 'e.g. JavaScript / JS'}
            hint="Separate other accepted answers with /."
            multiline={q.check === 'manual'}
          />
        </>
      ) : null}

      {q.type === 'enumeration' ? (
        <View style={{ gap: 8 }}>
          <Text style={styles.small}>Expected items (any order · 1 point each)</Text>
          {q.items.map((it, ii) => (
            <Row key={ii} style={{ gap: 8 }}>
              <Text style={styles.num}>{ii + 1}.</Text>
              <TextInput
                value={it}
                onChangeText={(t) => onChange({ items: q.items.map((x, xi) => (xi === ii ? t : x)) })}
                placeholder={ii === 0 ? 'e.g. HTML' : ii === 2 ? 'e.g. JavaScript / JS' : 'Item'}
                placeholderTextColor={colors.muted}
                style={[styles.choiceInput, styles.itemInput]}
              />
              {q.items.length > 1 ? (
                <Pressable onPress={() => onChange({ items: q.items.filter((_, xi) => xi !== ii) })} hitSlop={8} accessibilityLabel={`Remove item ${ii + 1}`}>
                  <Ionicons name="remove-circle-outline" size={20} color={colors.muted} />
                </Pressable>
              ) : null}
            </Row>
          ))}
          <Button title="Add item" icon="add" variant="ghost" small onPress={() => onChange({ items: [...q.items, ''] })} />
          <Caption>Separate other accepted spellings with /. Students get as many blanks as there are items.</Caption>
        </View>
      ) : null}

      {q.type === 'essay' ? (
        <Field label="Grading guide (only you see this)" value={q.guide} onChangeText={(t) => onChange({ guide: t })} placeholder="Key points a complete answer mentions." multiline />
      ) : null}

      {q.type !== 'enumeration' ? (
        <NumberField label="Points" value={q.points} onChange={(v) => onChange({ points: v })} step={1} min={1} max={100} />
      ) : (
        <Caption>Worth {q.items.filter((x) => alternatives(x).length).length} point(s) — one per item.</Caption>
      )}
    </Card>
  );
}

const styles = themed(() => StyleSheet.create({
  qLabel: { fontSize: 11, fontWeight: '800', letterSpacing: 1, color: colors.primary, flex: 1 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 13, fontWeight: '700', color: colors.text },
  prompt: { fontSize: 16, fontWeight: '700', color: colors.text, minHeight: 44, borderBottomWidth: 1.5, borderBottomColor: colors.line, paddingVertical: 6 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 6 },
  choiceCorrect: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  letter: { width: 32, height: 32, borderRadius: 16, borderWidth: 1.5, borderColor: colors.mint, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  letterCorrect: { backgroundColor: colors.primary, borderColor: colors.primary },
  letterText: { fontWeight: '800', color: colors.text },
  choiceInput: { flex: 1, fontSize: 15, color: colors.text, paddingVertical: 8 },
  itemInput: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingHorizontal: 10 },
  num: { width: 22, fontWeight: '800', color: colors.textSoft },
  small: { fontSize: 13, fontWeight: '700', color: colors.text },
  tf: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, paddingVertical: 12 },
  tfText: { fontWeight: '800', fontSize: 15, color: colors.text },
  link: { color: colors.goldInk, fontSize: 13, fontWeight: '800' },
  flagged: { borderColor: colors.gold, borderWidth: 1.5 },
  flagNote: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: radius.md, backgroundColor: colors.goldSoft },
  method: { flex: 1, alignItems: 'center', gap: 4, padding: 14, borderRadius: radius.md, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.background },
  methodOn: { borderStyle: 'solid', borderColor: colors.primary, backgroundColor: colors.primarySoft },
  methodTitle: { fontSize: 14, fontWeight: '800', color: colors.text, maxWidth: '100%' },
  paste: { minHeight: 180, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, padding: 12, fontSize: 14, color: colors.text, textAlignVertical: 'top', fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) },
  sumRow: { paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, alignItems: 'flex-start' },
  sumValue: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.text },
}));
