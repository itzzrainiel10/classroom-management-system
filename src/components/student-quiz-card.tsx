import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ClassTag, classStripe } from '@/components/class-color';
import { QuizBadge, quizHref } from '@/components/quiz-badge';
import { Card, H2 } from '@/components/ui';
import { colors, themed } from '@/constants/theme';
import { quizAvailability, type QuizSummary } from '@/lib/data';
import { fmtDateTime } from '@/lib/format';

const STATE_LABEL = { open: 'Available', retake: 'Try again', in_progress: 'In progress', not_open: 'Coming up', closed: 'Missed', waiting: 'Submitted', done: 'Completed' } as const;

/**
 * One quiz / exam for a student: status, title, class, length and the deadline. Tapping opens it
 * (or its results once finished).
 */
export function StudentQuizCard({ q, finished = false }: { q: QuizSummary; finished?: boolean }) {
  const s = quizAvailability(q, q.mine);
  const when = s.state === 'not_open' && q.opens_at ? `Opens ${fmtDateTime(q.opens_at)}` : q.due_at ? `Due ${fmtDateTime(q.due_at)}` : 'No deadline';
  return (
    <Pressable
      onPress={() => router.push(finished && s.submitted ? `/student/quiz/result/${q.id}` : quizHref(q))}
      accessibilityRole="button"
      style={({ pressed }) => [pressed && { opacity: 0.85 }]}>
      <Card style={[styles.card, classStripe(q.class?.code)]}>
        <View style={styles.top}>
          <Text style={styles.state}>{STATE_LABEL[s.state].toUpperCase()}</Text>
          <QuizBadge q={q} />
        </View>
        <H2>{q.title}</H2>
        <ClassTag code={q.class?.code} section={q.class?.section} />
        <View style={styles.meta}>
          <View style={styles.metaItem}>
            <Ionicons name="help-circle-outline" size={14} color={colors.textSoft} />
            <Text style={styles.metaText}>
              {q.questions} question{q.questions === 1 ? '' : 's'}
            </Text>
          </View>
          <View style={styles.metaItem}>
            <Ionicons name="timer-outline" size={14} color={colors.textSoft} />
            <Text style={styles.metaText}>{q.time_limit_minutes} min</Text>
          </View>
          {/* The badge above already shows the deadline; only an opening time is added here. */}
          {s.state === 'not_open' && q.opens_at ? (
            <View style={[styles.metaItem, { flexShrink: 1 }]}>
              <Ionicons name="calendar-clear-outline" size={14} color={colors.textSoft} />
              <Text style={styles.metaText} numberOfLines={1}>
                {when}
              </Text>
            </View>
          ) : null}
        </View>
      </Card>
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    card: { gap: 8 },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    state: { color: colors.textSoft, fontSize: 11.5, fontWeight: '800', letterSpacing: 1.1 },
    meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 14, rowGap: 4, marginTop: 2 },
    metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    metaText: { color: colors.textSoft, fontSize: 12.5, fontWeight: '600' },
  }),
);
