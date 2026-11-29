import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { Body, Button, Caption, Card, Empty, H1, Label, Loading, OfflineNote, Row, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useRemote } from '@/hooks/use-remote';
import { fetchQuizToTake, quizAvailability } from '@/lib/data';
import { fmtDateTime } from '@/lib/format';

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <Row style={{ justifyContent: 'space-between', paddingVertical: 6 }}>
      <Caption>{label}</Caption>
      <Body style={{ fontWeight: '700', flexShrink: 1, textAlign: 'right' }}>{value}</Body>
    </Row>
  );
}

export default function QuizIntro() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, loading, offline, savedAt } = useRemote(`quiz-take:${id}`, () => fetchQuizToTake(id));
  if (loading && !data) return <Loading />;
  if (!data?.quiz) return <Screen><Empty icon="alert-circle-outline" title="Quiz not available" body="Ask your instructor if it has been published." /></Screen>;
  const { quiz, questions, mine } = data;
  const s = quizAvailability(quiz, mine);
  const noun = quiz.kind === 'exam' ? 'exam' : 'quiz';
  const count = quiz.question_count && quiz.question_count < questions.length ? quiz.question_count : questions.length;
  const take = () => router.push(`/student/quiz/take/${id}`);
  const results = () => router.replace(`/student/quiz/result/${id}`);

  const footer = (() => {
    switch (s.state) {
      case 'in_progress':
        return <Button title={`Continue ${noun}`} iconRight="arrow-forward" onPress={take} />;
      case 'open':
        return <Button title={`Take ${noun}`} iconRight="arrow-forward" disabled={!questions.length} onPress={take} />;
      case 'retake':
        return (
          <Row>
            <Button title="My results" variant="secondary" style={{ flex: 1 }} onPress={results} />
            <Button title={`Try again (${s.used + 1} of ${s.max})`} iconRight="refresh" style={{ flex: 2 }} onPress={take} />
          </Row>
        );
      case 'not_open':
        return <Button title={`Opens ${fmtDateTime(quiz.opens_at)}`} disabled onPress={() => {}} />;
      case 'closed':
        return <Button title="The deadline has passed" disabled onPress={() => {}} />;
      default:
        return <Button title="View my results" onPress={results} />;
    }
  })();

  const tips = [
    'Make sure you have a stable connection.',
    `Your timer starts when you begin and keeps running if you leave. Your answers are saved as you go.`,
    quiz.due_at ? `Submit before ${fmtDateTime(quiz.due_at)}. When time runs out your answers are submitted automatically.` : 'When time runs out your answers are submitted automatically.',
    s.max > 1 ? `You can take it ${s.max} times. Your latest attempt is the one that counts.` : 'You can submit only once.',
  ];

  return (
    <Screen footer={footer}>
      <OfflineNote show={offline} savedAt={savedAt} />
      <View style={{ gap: 4 }}>
        <Label>
          {quiz.class?.code} · Section {quiz.class?.section}
        </Label>
        <H1>{quiz.title}</H1>
        {quiz.description ? <Caption>{quiz.description}</Caption> : null}
      </View>
      <Card>
        <Detail label="Questions" value={String(count)} />
        <Detail label="Time limit" value={`${quiz.time_limit_minutes} minutes`} />
        <Detail label="Passing score" value={`${quiz.passing_score}%`} />
        {quiz.opens_at ? <Detail label="Opens" value={fmtDateTime(quiz.opens_at)} /> : null}
        <Detail label="Deadline" value={fmtDateTime(quiz.due_at)} />
        <Detail label="Attempts" value={s.used ? `${s.used} of ${s.max} used` : String(s.max)} />
        <Detail label="Results" value={quiz.show_results === false ? (quiz.results_released_at ? 'Released' : 'After your instructor releases them') : 'Right after you submit'} />
      </Card>
      {s.state === 'waiting' ? (
        <Card tone="gold" style={{ gap: 4 }}>
          <Label>Being checked</Label>
          <Caption style={{ color: colors.text }}>Your instructor is still checking some answers from your last attempt. You can try again once that’s done.</Caption>
        </Card>
      ) : null}
      <Card tone="soft" style={{ gap: 8 }}>
        <Label>Before you begin</Label>
        {tips.map((t) => (
          <Row key={t} style={{ gap: 8 }}>
            <Ionicons name="checkmark-circle" size={18} color={colors.primary} />
            <Caption style={{ flex: 1, color: colors.text }}>{t}</Caption>
          </Row>
        ))}
        <Caption>If you lose signal, your answers are saved on your phone and sent when you’re back online.</Caption>
      </Card>
    </Screen>
  );
}
