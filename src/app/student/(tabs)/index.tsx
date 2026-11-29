import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { HeroBackdrop, HeroLogoWatermark, HeroTopBar } from '@/components/hero';
import { MenuRow } from '@/components/menu-row';
import { RenewalCardView, useRenewalState } from '@/components/renewal-card';
import { SemesterEndedCard, useSemesterEnded } from '@/components/semester';
import { OfficialClassCard, TermBanner, inSession, termPhase, useTimetable } from '@/components/official-schedule';
import { UploadStatus } from '@/components/upload-status';
import { Caption, Card, Label, OfflineNote, OnPrimary, Screen } from '@/components/ui';
import { colors, radius, shadow, themed } from '@/constants/theme';
import { useRemote } from '@/hooks/use-remote';
import { useSeen } from '@/hooks/use-seen';
import { fetchUnreadCount } from '@/lib/messages';
import { doneMark, useStudentHome } from '@/hooks/use-student';
import { useOutbox } from '@/lib/outbox';
import { useAuth } from '@/lib/auth';
import { markDoneOp, quizAvailability } from '@/lib/data';
import { firstName, fmtDateTime } from '@/lib/format';

export default function StudentHome() {
  const { fullName, loginProvider } = useAuth();
  // Between semesters Home shows only the semester-ended card (and renewal), nothing else.
  const ended = useSemesterEnded();
  const { data, offline, savedAt, refresh } = useStudentHome();
  const renewal = useRenewalState();
  const { save } = useOutbox();
  const unreadMessages = useRemote('unread-messages', fetchUnreadCount);
  const seenClasses = useSeen('classes');
  const seenQuizzes = useSeen('quizzes');
  const seenAssignments = useSeen('assignments');
  const seenAnnouncements = useSeen('announcements');
  const quizzes = data?.quizzes ?? [];
  const timetable = useTimetable();
  const today = ((new Date().getDay() + 6) % 7) + 1;
  const phase = termPhase(timetable.data?.term);
  const todays = inSession(timetable.data?.term, new Date()) ? (timetable.data?.classes ?? []).filter((c) => c.day_of_week === today) : [];
  // What the student still has to do: quizzes to take or finish, and assignments not yet due.
  const now = Date.now();
  // Everything the instructors posted that the student still has to do: every quiz / exam not yet
  // finished (including ones that open later and ones they can retake) and every assignment.
  const quizKind = (k?: string) => (k === 'exam' ? 'Exam' : 'Quiz');
  const tasks = [
    ...quizzes.flatMap((q) => {
      const s = quizAvailability(q, q.mine);
      if (!['open', 'in_progress', 'retake', 'not_open'].includes(s.state)) return [];
      const kind = s.state === 'in_progress' ? `${quizKind(q.kind)} · in progress` : s.state === 'retake' ? `${quizKind(q.kind)} · try again (${s.max - s.used} left)` : quizKind(q.kind);
      const when = s.state === 'not_open' ? `Opens ${fmtDateTime(q.opens_at)}` : q.due_at ? `Due ${fmtDateTime(q.due_at)}` : 'No deadline';
      return [{ id: `q-${q.id}`, icon: 'create' as const, kind, title: q.title, cls: q.class?.code ?? '', sort: (s.state === 'not_open' ? q.opens_at : q.due_at) ?? '9', when, late: false, open: () => router.push(`/student/quiz/${q.id}`), markDone: null as null | (() => void) }];
    }),
    // Assignments the student marked done leave the list (undo on the Assignments screen).
    ...(data?.feed.assignments ?? []).filter((a) => !doneMark(data, a.id)).map((a) => {
      const late = !!a.due_at && new Date(a.due_at).getTime() < now;
      return {
        id: `a-${a.id}`,
        icon: 'document-text' as const,
        kind: 'Activity',
        title: a.title,
        cls: a.class?.code ?? '',
        // Overdue ones go to the end of the list.
        sort: late ? `~${a.due_at}` : a.due_at ?? '9',
        when: a.due_at ? `${late ? 'Was due' : 'Due'} ${fmtDateTime(a.due_at)}` : 'No deadline',
        late,
        open: () => router.push('/student/assignments'),
        markDone: () => {
          const o = markDoneOp(a.id, a.title);
          void save(o.op, o.label);
        },
      };
    }),
  ].sort((a, b) => a.sort.localeCompare(b.sort));
  const shown = tasks;
  const doneCount = (data?.feed.assignments ?? []).filter((a) => doneMark(data, a.id)).length;
  // "N new": things the instructors posted that the student hasn't opened yet.
  const badge = (n: number) => (n > 0 ? `${n > 99 ? '99+' : n} new` : undefined);
  const newClasses = seenClasses.newCount((data?.classes ?? []).map((c) => c.id));
  const newQuizzes = seenQuizzes.newCount(quizzes.filter((q) => ['open', 'in_progress', 'retake', 'not_open'].includes(quizAvailability(q, q.mine).state)).map((q) => q.id));
  const newAssignments = seenAssignments.newCount((data?.feed.assignments ?? []).filter((a) => !doneMark(data, a.id)).map((a) => a.id));
  const newAnnouncements = seenAnnouncements.newCount((data?.feed.announcements ?? []).map((a) => a.id));
  const onlyRenewal = loginProvider === 'google' && ((renewal.loading && !renewal.data) || Boolean(renewal.data?.open && !renewal.data.renewal));

  if (onlyRenewal) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.primary }} edges={['top']}>
        <Screen onRefresh={renewal.refresh}>
          <View style={styles.hero}>
            <HeroLogoWatermark />
            <HeroTopBar role="Student" onSettings={() => router.push('/settings')} onBell={() => router.push('/student/notifications')} />
            <OnPrimary size="lg">Renew your enrollment</OnPrimary>
            <OnPrimary>Complete your renewal to access your dashboard.</OnPrimary>
          </View>
          {renewal.data ? (
            <RenewalCardView role="student" data={renewal.data} />
          ) : (
            <Card style={{ gap: 8 }}>
              <Label>Checking your renewal</Label>
              <Caption>Loading your semester renewal status.</Caption>
            </Card>
          )}
        </Screen>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.primary }} edges={['top']}>
      <Screen onRefresh={refresh}>
        <View style={styles.hero}>
          <HeroBackdrop />
          <HeroTopBar role="Student" onSettings={() => router.push('/settings')} onBell={() => router.push('/student/notifications')} />
          <OnPrimary size="lg">Hello, {fullName ? firstName(fullName) : 'Student'}!</OnPrimary>
          <OnPrimary>Welcome back. Keep moving forward.</OnPrimary>
          {/* Shown only while there is something to do: when everything is done the card disappears. */}
          {ended || !data || !tasks.length ? null : (
          <View style={styles.todo}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={styles.todoTitle}>To do</Text>
              <Text style={styles.todoCount}>{`${tasks.length} task${tasks.length === 1 ? '' : 's'}`}</Text>
            </View>
            {shown.map((t) => (
                <Pressable key={t.id} onPress={t.open} accessibilityRole="button" style={({ pressed }) => [styles.task, pressed && { opacity: 0.7 }]}>
                  <View style={styles.taskIcon}>
                    <Ionicons name={t.icon} size={16} color={colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.taskTitle} numberOfLines={1}>
                      {t.title}
                    </Text>
                    <Caption numberOfLines={1}>
                      {t.kind}
                      {t.cls ? ` · ${t.cls}` : ''} · <Text style={t.late ? { color: colors.danger } : undefined}>{t.when}</Text>
                    </Caption>
                  </View>
                  {t.markDone ? (
                    <Pressable onPress={t.markDone} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Mark “${t.title}” as done`} style={styles.doneBtn}>
                      <Ionicons name="ellipse-outline" size={24} color={colors.primary} />
                    </Pressable>
                  ) : (
                    <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                  )}
                </Pressable>
              ))}
            {tasks.some((t) => t.markDone) || doneCount ? (
              <Pressable onPress={() => router.push('/student/assignments')} accessibilityRole="button">
                <Caption>
                  {tasks.some((t) => t.markDone) ? 'Tap ○ when you finish an activity.' : ''}
                  {doneCount ? `${tasks.some((t) => t.markDone) ? ' ' : ''}${doneCount} marked done · see Activities to undo.` : ''}
                </Caption>
              </Pressable>
            ) : null}
          </View>
          )}
        </View>

        <OfflineNote show={offline} savedAt={savedAt} />
        <UploadStatus />

        <SemesterEndedCard role="student" />
        <RenewalCardView role="student" data={renewal.data} />
        {ended ? null : (
          <>
        <Card style={{ gap: 10 }}>
          <Label>Today’s classes</Label>
          <TermBanner term={timetable.data?.term} extra={timetable.data?.section?.name ?? 'No section yet'} />
          {todays.length ? (
            todays.map((c) => <OfficialClassCard key={c.id} c={c} viewer="student" />)
          ) : (
            <Caption>
              {!timetable.data?.section
                ? 'Choose your section above to see your classes.'
                : phase === 'ended'
                  ? 'The semester has ended.'
                  : phase === 'upcoming'
                    ? 'The semester hasn’t started yet. See Schedule for your upcoming classes.'
                    : 'No classes today.'}
            </Caption>
          )}
        </Card>

        <Label>Your menu</Label>
        <View style={{ gap: 10 }}>
          <MenuRow icon="book" title="My Classes" body="Your learning, all in one place." onPress={() => router.push('/student/classes')} badge={badge(newClasses)} />
          <MenuRow icon="create" title="Quizzes" body="Answer quizzes and see your scores." onPress={() => router.push('/student/quizzes')} badge={badge(newQuizzes)} />
          <MenuRow icon="document-text" title="Activities" body="Turn in your work and keep track of deadlines." onPress={() => router.push('/student/assignments')} badge={badge(newAssignments)} />
          <MenuRow icon="chatbubbles" title="Messages" body="Talk privately with your instructors." onPress={() => router.push('/messages')} badge={unreadMessages.data ? `${unreadMessages.data > 99 ? '99+' : unreadMessages.data} new` : undefined} />
          <MenuRow icon="megaphone" title="Announcements" body="The latest from your instructor." onPress={() => router.push('/student/announcements')} badge={badge(newAnnouncements)} />
          <MenuRow icon="checkmark-done" title="Attendance" body="Your attendance in each class." onPress={() => router.push('/student/attendance')} />
          <MenuRow icon="calendar" title="Schedule" body="Your week at a glance." onPress={() => router.push('/student/schedule')} />
          <MenuRow icon="archive" title="My Semesters" body="Grades and attendance from past semesters." onPress={() => router.push('/student/semesters')} />
        </View>
          </>
        )}
      </Screen>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  hero: { backgroundColor: colors.primary, marginHorizontal: -20, marginTop: -20, padding: 20, paddingTop: 12, paddingBottom: 26, gap: 6, borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl, overflow: 'hidden' },
  todo: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 16, gap: 10, marginTop: 16, ...shadow.lg },
  todoTitle: { fontWeight: '800', color: colors.text, fontSize: 15 },
  todoCount: { fontWeight: '800', color: colors.primary },
  task: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  taskIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  doneBtn: { padding: 2 },
  taskTitle: { fontWeight: '700', color: colors.text, fontSize: 14.5 },
}));
