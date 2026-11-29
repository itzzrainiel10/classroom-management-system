import Ionicons from '@expo/vector-icons/Ionicons';
import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Caption, Empty, Loading, ProgressBar, Row, Screen } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { useRemote } from '@/hooks/use-remote';
import {
  fetchQuizToTake,
  saveQuizProgress,
  startQuiz,
  submitAttemptNow,
  submitAttemptOp,
  typeLabel,
  type Question,
  type Response,
  type StartedQuiz,
} from '@/lib/data';
import { mmss } from '@/lib/format';
import { cacheGet, cacheSet } from '@/lib/offline';
import { useOutbox } from '@/lib/outbox';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
/** Answers are sent to the server this long after the last change (and when the app goes to the background). */
const SAVE_DELAY_MS = 1500;

/** One response object per question; empty object = not answered. */
type R = { choice?: number; value?: boolean; correction?: string; text?: string; items?: string[] };
type Answers = Record<string, R>;
/** The attempt as this phone knows it (server attempt, or one started offline). */
type Session = StartedQuiz & { skewMs: number; local?: boolean };

function isAnswered(q: Question, r: R | undefined) {
  if (!r) return false;
  switch (q.type ?? 'multiple_choice') {
    case 'multiple_choice':
      return r.choice != null && r.choice >= 0;
    case 'true_false':
      return typeof r.value === 'boolean';
    case 'modified_true_false':
      return r.value === true || (r.value === false && !!r.correction?.trim());
    case 'enumeration':
      return !!r.items?.some((x) => x.trim());
    default:
      return !!r.text?.trim();
  }
}

/** Answer in the shape the server scores (see score_response). */
function toResponse(q: Question, r: R | undefined): Response {
  const a = r ?? {};
  switch (q.type ?? 'multiple_choice') {
    case 'multiple_choice':
      return a.choice != null ? { choice: a.choice } : {};
    case 'true_false':
      return typeof a.value === 'boolean' ? { value: a.value } : {};
    case 'modified_true_false':
      return typeof a.value === 'boolean' ? { value: a.value, correction: (a.correction ?? '').trim() } : {};
    case 'enumeration':
      return { items: (a.items ?? []).map((x) => x.trim()).filter(Boolean) };
    default:
      return { text: (a.text ?? '').trim() };
  }
}

const HINT: Record<string, string> = {
  multiple_choice: 'Select one answer.',
  true_false: 'Is the statement True or False?',
  modified_true_false: 'If False, write the word that makes the statement true.',
  identification: 'Type your answer.',
  short_answer: 'Answer in a few words or a sentence.',
  enumeration: 'Fill in each blank. Order doesn’t matter.',
  essay: 'Write your answer. Your instructor grades this.',
};

const answersKey = (quizId: string, attemptKey: string) => `quiz-answers:${quizId}:${attemptKey}`;
const localKey = (quizId: string) => `quiz-local-attempt:${quizId}`;

export default function TakeQuiz() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useRemote(`quiz-take:${id}`, () => fetchQuizToTake(id));
  const { save } = useOutbox();
  const [session, setSession] = useState<Session | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [left, setLeft] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showNav, setShowNav] = useState(false);
  /** Shown when the student tries to go on without answering the current question. */
  const [needAnswer, setNeedAnswer] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'phone'>('idle');
  const submitted = useRef(false);
  const dirty = useRef(false);
  const answersRef = useRef<Answers>({});
  answersRef.current = answers;

  const quiz = data?.quiz;
  const noun = quiz?.kind === 'exam' ? 'exam' : 'quiz';

  // Start or resume the attempt: on the server when online, otherwise on this phone.
  useEffect(() => {
    if (!quiz || session || startError) return;
    let alive = true;
    (async () => {
      try {
        const started = await startQuiz(quiz.id);
        let s: Session;
        if (started) {
          s = { ...started, choice_orders: started.choice_orders ?? {}, skewMs: new Date(started.server_now).getTime() - Date.now() };
        } else {
          const saved = await cacheGet<Session>(localKey(quiz.id));
          if (saved?.value) s = saved.value;
          else {
            const now = Date.now();
            const limitEnd = now + quiz.time_limit_minutes * 60_000;
            const due = quiz.due_at ? new Date(quiz.due_at).getTime() : Infinity;
            s = {
              attempt_key: randomUUID(),
              attempt_no: (data?.mine?.attempts_used ?? 0) + 1,
              question_ids: (data?.questions ?? []).map((q) => q.id),
              choice_orders: {},
              responses: {},
              started_at: new Date(now).toISOString(),
              deadline_at: new Date(Math.min(limitEnd, due)).toISOString(),
              server_now: new Date(now).toISOString(),
              skewMs: 0,
              local: true,
            };
            await cacheSet(localKey(quiz.id), s);
          }
        }
        // Answers saved on this phone are at least as new as the server's copy.
        let cached = (await cacheGet<Answers>(answersKey(quiz.id, s.attempt_key)))?.value ?? null;
        if (started) {
          // Began offline earlier, back online now: keep what was typed for the questions of this attempt.
          const offlineRun = (await cacheGet<Session>(localKey(quiz.id)))?.value;
          if (offlineRun) {
            const typed = (await cacheGet<Answers>(answersKey(quiz.id, offlineRun.attempt_key)))?.value ?? {};
            const keep = Object.fromEntries(Object.entries(typed).filter(([qid]) => s.question_ids.includes(qid)));
            cached = { ...(s.responses as Answers), ...keep, ...(cached ?? {}) };
            await cacheSet(localKey(quiz.id), null);
            dirty.current = Object.keys(keep).length > 0;
          }
        }
        if (!alive) return;
        setAnswers(cached ?? (s.responses as Answers) ?? {});
        setSession(s);
      } catch (e) {
        if (alive) setStartError(e instanceof Error ? e.message : 'Could not start.');
      }
    })();
    return () => {
      alive = false;
    };
  }, [quiz, session, startError, data?.mine?.attempts_used, data?.questions]);

  const questions = useMemo(() => {
    const byId = new Map((data?.questions ?? []).map((q) => [q.id, q]));
    return (session?.question_ids ?? []).map((qid) => byId.get(qid)).filter((q): q is Question => !!q);
  }, [data?.questions, session?.question_ids]);

  // Timer from the attempt's deadline (server clock), so leaving and coming back doesn't reset it.
  useEffect(() => {
    if (!session) return;
    const end = new Date(session.deadline_at).getTime();
    const tick = () => setLeft(Math.max(0, (end - (Date.now() + session.skewMs)) / 1000));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [session]);

  const payload = useCallback(
    (a: Answers) => Object.fromEntries(questions.map((q) => [q.id, toResponse(q, a[q.id])])) as Record<string, Response>,
    [questions],
  );

  /** Saves on the phone right away and on the server when online. */
  const persist = useCallback(async () => {
    if (!quiz || !session || submitted.current || !dirty.current) return;
    dirty.current = false;
    const a = answersRef.current;
    await cacheSet(answersKey(quiz.id, session.attempt_key), a);
    if (session.local) return setSaveState('phone');
    setSaveState('saving');
    try {
      const ok = await saveQuizProgress(quiz.id, session.attempt_key, payload(a));
      setSaveState(ok ? 'saved' : 'phone');
    } catch {
      setSaveState('phone');
    }
  }, [quiz, session, payload]);

  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(() => void persist(), SAVE_DELAY_MS);
    return () => clearTimeout(t);
  }, [answers, persist]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') void persist();
    });
    return () => sub.remove();
  }, [persist]);

  const set = (qid: string, patch: R) => {
    dirty.current = true;
    setAnswers((a) => ({ ...a, [qid]: { ...(a[qid] ?? {}), ...patch } }));
  };

  const submit = async () => {
    if (!quiz || !session || submitted.current) return;
    submitted.current = true;
    setSubmitting(true);
    const body = payload(answersRef.current);
    try {
      await cacheSet(answersKey(quiz.id, session.attempt_key), answersRef.current);
      const res = await submitAttemptNow(quiz.id, session.attempt_key, body, session.started_at);
      if (!res) {
        const o = submitAttemptOp(quiz.id, session.attempt_key, body, session.started_at, quiz.title);
        await cacheSet(`attempt-pending:${quiz.id}`, { answers: body, startedAt: session.started_at, savedAt: new Date().toISOString() });
        await save(o.op, o.label);
      }
      await cacheSet(localKey(quiz.id), null);
      router.replace(`/student/quiz/result/${quiz.id}`);
    } catch (e) {
      submitted.current = false;
      setSubmitting(false);
      Alert.alert('Could not submit', e instanceof Error ? e.message : 'Please try again.');
    }
  };

  useEffect(() => {
    if (left === 0) void submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left]);

  if (startError) {
    return (
      <Screen footer={<Button title="Back" variant="secondary" onPress={() => router.back()} />}>
        <Empty icon="lock-closed-outline" title={`Can’t start this ${noun}`} body={startError} />
      </Screen>
    );
  }
  if (!data || !session) return <Loading />;
  if (!quiz || !questions.length) return <Screen><Empty icon="alert-circle-outline" title="Not available" body="Open it again while online." /></Screen>;

  const q = questions[Math.min(index, questions.length - 1)];
  if (!q) return null;
  const type = q.type ?? 'multiple_choice';
  const r = answers[q.id] ?? {};
  const isLast = index >= questions.length - 1;
  const answered = questions.filter((qq) => isAnswered(qq, answers[qq.id])).length;
  const order = session.choice_orders[q.id] ?? q.choices.map((_, i) => i);
  // Students answer in order: they can go back to any question, but not past one they haven't answered.
  const currentDone = isAnswered(q, answers[q.id]);
  const firstOpen = questions.findIndex((qq) => !isAnswered(qq, answers[qq.id]));
  const reachable = (i: number) => i <= index || firstOpen === -1 || i <= firstOpen;
  const goNext = () => {
    if (!currentDone) return setNeedAnswer(true);
    setNeedAnswer(false);
    setIndex((i) => i + 1);
  };
  const goTo = (i: number) => {
    if (!reachable(i)) {
      setNeedAnswer(true);
      setShowNav(false);
      return;
    }
    setNeedAnswer(false);
    setIndex(i);
    setShowNav(false);
  };
  const saveText = { idle: '', saving: 'Saving…', saved: 'All answers saved', phone: 'Saved on this phone' }[saveState];

  const exit = () =>
    Alert.alert(`Leave the ${noun}?`, 'Your answers are saved, but the timer keeps running. Come back before it runs out.', [
      { text: 'Stay', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: async () => {
          dirty.current = true;
          await persist();
          router.back();
        },
      },
    ]);

  const confirmSubmit = () => {
    if (!currentDone) return setNeedAnswer(true);
    const missing = questions.length - answered;
    if (missing > 0)
      Alert.alert(`Submit ${noun}?`, `You left ${missing} question${missing === 1 ? '' : 's'} unanswered.`, [
        { text: 'Keep answering', style: 'cancel' },
        { text: 'Submit', onPress: () => void submit() },
      ]);
    else
      Alert.alert(`Submit ${noun}?`, 'You can’t change your answers after submitting.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Submit', onPress: () => void submit() },
      ]);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={styles.top}>
        <Pressable onPress={exit} hitSlop={10} accessibilityLabel={`Leave ${noun}`}>
          <Ionicons name="close" size={24} color={colors.text} />
        </Pressable>
        <Pressable style={{ flex: 1 }} onPress={() => setShowNav((v) => !v)} accessibilityRole="button" accessibilityLabel="Show all questions">
          <Text style={styles.qTitle} numberOfLines={1}>
            {quiz.class?.code} · {quiz.title}
          </Text>
          <Row style={{ gap: 4 }}>
            <Caption>
              Question {index + 1} of {questions.length} · {answered} answered
            </Caption>
            <Ionicons name={showNav ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSoft} />
          </Row>
        </Pressable>
        <View style={[styles.timer, left != null && left < 60 && { backgroundColor: colors.dangerSoft }]} accessibilityLabel={left == null ? 'Timer' : `${Math.ceil(left / 60)} minutes left`}>
          <Ionicons name="time-outline" size={16} color={left != null && left < 60 ? colors.danger : colors.primary} />
          <Text style={[styles.timerText, left != null && left < 60 && { color: colors.danger }]}>{left == null ? '--:--' : mmss(left)}</Text>
        </View>
      </View>
      <View style={{ paddingHorizontal: 20, gap: 6 }}>
        <ProgressBar value={answered / questions.length} />
        {showNav ? (
          <View style={styles.nav}>
            {questions.map((qq, i) => {
              const done = isAnswered(qq, answers[qq.id]);
              const here = i === index;
              return (
                <Pressable
                  key={qq.id}
                  onPress={() => goTo(i)}
                  accessibilityLabel={`Question ${i + 1}${done ? ', answered' : reachable(i) ? '' : ', locked until you answer the earlier questions'}`}
                  accessibilityState={{ disabled: !reachable(i) }}
                  style={[styles.navDot, done && styles.navDone, here && styles.navHere, !reachable(i) && { opacity: 0.35 }]}>
                  <Text style={[styles.navText, (done || here) && { color: here ? colors.text : colors.onPrimary }]}>{i + 1}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
      <Screen
        footer={
          <View style={{ gap: 10 }}>
          {needAnswer && !currentDone ? (
            <View style={styles.needAnswer} accessibilityLiveRegion="polite" accessibilityRole="alert">
              <Ionicons name="alert-circle" size={18} color={colors.danger} />
              <Text style={styles.needAnswerText}>Answer this question before you go on.</Text>
            </View>
          ) : null}
          <Row>
            <Button
              title="Back"
              variant="secondary"
              disabled={index === 0}
              style={{ flex: 1 }}
              onPress={() => {
                setNeedAnswer(false);
                setIndex((i) => i - 1);
              }}
            />
            {isLast ? (
              <Button title="Submit" icon="checkmark" style={[{ flex: 2 }, !currentDone && { opacity: 0.5 }]} loading={submitting} onPress={confirmSubmit} />
            ) : (
              <Button title="Next" iconRight="arrow-forward" style={[{ flex: 2 }, !currentDone && { opacity: 0.5 }]} onPress={goNext} />
            )}
          </Row>
          </View>
        }>
        <Text style={styles.label}>
          QUESTION {index + 1} · {typeLabel(type).toUpperCase()} · {q.points ?? 1} PT{(q.points ?? 1) === 1 ? '' : 'S'}
        </Text>
        <Text style={styles.prompt}>{q.prompt}</Text>
        <Caption>{HINT[type]}</Caption>

        {type === 'multiple_choice' ? (
          <View style={{ gap: 10 }}>
            {order.map((ci, shown) => {
              const c = q.choices[ci];
              if (c == null) return null;
              const picked = r.choice === ci;
              return (
                <Pressable key={ci} accessibilityRole="radio" accessibilityState={{ selected: picked }} onPress={() => set(q.id, { choice: ci })} style={[styles.choice, picked && styles.choicePicked]}>
                  <View style={[styles.letter, picked && styles.letterPicked]}>
                    <Text style={[styles.letterText, picked && { color: colors.text }]}>{LETTERS[shown]}</Text>
                  </View>
                  <Text style={[styles.choiceText, picked && { color: colors.onPrimary }]}>{c}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {type === 'true_false' || type === 'modified_true_false' ? (
          <View style={{ gap: 10 }}>
            <Row style={{ gap: 10 }}>
              {[true, false].map((v) => {
                const picked = r.value === v;
                return (
                  <Pressable key={String(v)} accessibilityRole="radio" accessibilityState={{ selected: picked }} onPress={() => set(q.id, { value: v })} style={[styles.tf, picked && styles.choicePicked]}>
                    <Ionicons name={v ? 'checkmark-circle' : 'close-circle'} size={22} color={picked ? colors.gold : colors.primary} />
                    <Text style={[styles.choiceText, { flex: 0 }, picked && { color: colors.onPrimary }]}>{v ? 'True' : 'False'}</Text>
                  </Pressable>
                );
              })}
            </Row>
            {type === 'modified_true_false' && r.value === false ? (
              <TextInput
                value={r.correction ?? ''}
                onChangeText={(t) => set(q.id, { correction: t })}
                placeholder="Word that makes it true"
                placeholderTextColor={colors.muted}
                autoCapitalize="none"
                style={styles.input}
              />
            ) : null}
          </View>
        ) : null}

        {type === 'identification' ? (
          <TextInput value={r.text ?? ''} onChangeText={(t) => set(q.id, { text: t })} placeholder="Your answer" placeholderTextColor={colors.muted} autoCapitalize="none" style={styles.input} />
        ) : null}

        {type === 'enumeration' ? (
          <View style={{ gap: 8 }}>
            {Array.from({ length: q.item_count ?? 1 }, (_, ii) => (
              <Row key={ii} style={{ gap: 10 }}>
                <Text style={styles.num}>{ii + 1}.</Text>
                <TextInput
                  value={r.items?.[ii] ?? ''}
                  onChangeText={(t) => {
                    const items = [...(r.items ?? [])];
                    items[ii] = t;
                    set(q.id, { items });
                  }}
                  placeholder={`Item ${ii + 1}`}
                  placeholderTextColor={colors.muted}
                  autoCapitalize="none"
                  style={[styles.input, { flex: 1 }]}
                />
              </Row>
            ))}
          </View>
        ) : null}

        {type === 'essay' || type === 'short_answer' ? (
          <TextInput
            value={r.text ?? ''}
            onChangeText={(t) => set(q.id, { text: t })}
            placeholder={type === 'essay' ? 'Write your answer here…' : 'Your answer'}
            placeholderTextColor={colors.muted}
            multiline
            style={[styles.input, { minHeight: type === 'essay' ? 180 : 90, textAlignVertical: 'top' }]}
          />
        ) : null}

        <Caption style={{ textAlign: 'center' }}>
          {answered} of {questions.length} answered{saveText ? ` · ${saveText}` : ''}
        </Caption>
      </Screen>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  needAnswer: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: radius.md, backgroundColor: colors.dangerSoft, borderWidth: 1, borderColor: colors.dangerLine },
  needAnswerText: { flex: 1, color: colors.danger, fontSize: 14, fontWeight: '700' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 12 },
  qTitle: { fontSize: 15, fontWeight: '800', color: colors.text },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.primarySoft, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill },
  timerText: { fontWeight: '800', color: colors.primary, fontVariant: ['tabular-nums'] },
  label: { fontSize: 11, fontWeight: '800', letterSpacing: 1, color: colors.primary },
  prompt: { fontSize: 22, fontWeight: '800', color: colors.text, letterSpacing: -0.3, lineHeight: 29 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: radius.lg, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  choicePicked: { backgroundColor: colors.primary, borderColor: colors.primary },
  letter: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  letterPicked: { backgroundColor: colors.gold },
  letterText: { fontWeight: '800', color: colors.primary, fontSize: 15 },
  choiceText: { flex: 1, fontSize: 16, fontWeight: '600', color: colors.text },
  tf: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 16, borderRadius: radius.lg, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  input: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16, color: colors.text },
  num: { width: 24, fontWeight: '800', color: colors.textSoft, fontSize: 15 },
  nav: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 8 },
  navDot: { width: 38, height: 38, borderRadius: 19, borderWidth: 1.5, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  navDone: { backgroundColor: colors.primary, borderColor: colors.primary },
  navHere: { backgroundColor: colors.gold, borderColor: colors.gold },
  navText: { fontWeight: '800', color: colors.text, fontSize: 13 },
}));
