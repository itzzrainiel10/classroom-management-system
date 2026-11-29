import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Caption, Card, Empty, H2, Label, Row } from '@/components/ui';
import { accentFor, colors, getA11y, onAccent, radius, shadow, themed } from '@/constants/theme';
import { useRemote } from '@/hooks/use-remote';
import { fetchMyTimetable, type OfficialClass, type Term } from '@/lib/data';
import { DAY_SHORT, DAYS, fmtTime } from '@/lib/format';
import { useLayout } from '@/lib/responsive';

const localDay = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const shortDay = (iso: string) => localDay(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** Where a date falls in the semester. Without dates set, every day counts as in session. */
export function termPhase(term: Term | null | undefined, on = new Date()): 'unset' | 'upcoming' | 'ongoing' | 'ended' {
  if (!term?.semester_start || !term.semester_end) return 'unset';
  const day = new Date(on.getFullYear(), on.getMonth(), on.getDate());
  if (day < localDay(term.semester_start)) return 'upcoming';
  if (day > localDay(term.semester_end)) return 'ended';
  return 'ongoing';
}

/** True when classes meet on this date (inside the semester's dates, or no dates set). */
export const inSession = (term: Term | null | undefined, on: Date) => {
  const p = termPhase(term, on);
  return p === 'unset' || p === 'ongoing';
};

/** "Aug 11 – Dec 19" for the semester, or null when dates aren't set. */
export function termDates(term: Term | null | undefined) {
  if (!term?.semester_start || !term.semester_end) return null;
  return `${shortDay(term.semester_start)} – ${shortDay(term.semester_end)}, ${localDay(term.semester_end).getFullYear()}`;
}

/** Official timetable for the signed-in user (cached for offline use). */
export function useTimetable() {
  return useRemote('my-timetable', fetchMyTimetable);
}

export function TermBanner({ term, extra }: { term: Term | null | undefined; extra?: string }) {
  if (!term) return null;
  const phase = termPhase(term);
  const dates = termDates(term);
  return (
    <View style={[styles.term, phase === 'ended' && { backgroundColor: colors.dangerSoft }, phase === 'upcoming' && { backgroundColor: colors.goldSoft }]}>
      <Ionicons name="school-outline" size={16} color={phase === 'ended' ? colors.danger : colors.primary} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.termText, phase === 'ended' && { color: colors.danger }]}>
          {term.current_semester} · AY {term.current_academic_year}
          {extra ? ` · ${extra}` : ''}
        </Text>
        {dates ? (
          <Text style={styles.termDates}>
            {phase === 'upcoming' ? `Classes start ${shortDay(term.semester_start!)} · ` : phase === 'ended' ? 'Semester ended · ' : 'Classes every week · '}
            {dates}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** Shown instead of the timetable once the semester's last day has passed. */
export function SemesterEnded({ term }: { term: Term | null | undefined }) {
  return <Empty icon="checkmark-done-outline" title="This semester has ended" body={`Classes ran ${termDates(term) ?? ''}. Your new schedule appears when the next semester is set up.`} />;
}

/** One official class: subject, time, section, room, instructor. */
export function OfficialClassCard({ c, viewer }: { c: OfficialClass; viewer: 'student' | 'instructor' }) {
  return (
    <Card style={[styles.classCard, { paddingVertical: 12 }]}>
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={styles.bar} />
        <View style={{ flex: 1, gap: 3 }}>
          <Caption style={{ fontWeight: '800', color: colors.primary }}>
            {fmtTime(c.start_time)}–{fmtTime(c.end_time)}
          </Caption>
          <H2>
            {c.subject_code} · {c.subject_name}
          </H2>
          <Caption>
            {viewer === 'instructor' ? `${c.section_name} · ` : ''}
            {c.room}
            {viewer === 'student' ? ` · ${c.instructor_name}` : ''}
          </Caption>
        </View>
      </Row>
    </Card>
  );
}

/** Whole week grouped by day. */
export function OfficialWeek({ classes, viewer, emptyBody }: { classes: OfficialClass[]; viewer: 'student' | 'instructor'; emptyBody: string }) {
  if (!classes.length) return <Empty icon="calendar-outline" title="No official classes yet" body={emptyBody} />;
  return (
    <>
      {DAYS.map((day, i) => {
        const rows = classes.filter((c) => c.day_of_week === i + 1);
        if (!rows.length) return null;
        return (
          <View key={day} style={{ gap: 8 }}>
            <Label>{day}</Label>
            {rows.map((c) => (
              <OfficialClassCard key={c.id} c={c} viewer={viewer} />
            ))}
          </View>
        );
      })}
    </>
  );
}

/* ---------- Week planner: one real calendar week at a time ---------- */

const DAY_MS = 24 * 60 * 60 * 1000;
const mondayOf = (d: Date) => {
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day;
};
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const md = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export type ExtraMeeting = { id: string; day_of_week: number; start_time: string; end_time: string; room: string; title: string; section?: string };
type Slot = { key: string; start: string; end: string; title: string; sub: string; extra: boolean };

/** Calendar week view: pick a week and a day, see that day's classes (official + extra meetings). */
export function WeekPlanner({
  classes,
  extras = [],
  term,
  viewer = 'instructor',
}: {
  classes: OfficialClass[];
  extras?: ExtraMeeting[];
  term: Term | null | undefined;
  viewer?: 'student' | 'instructor';
}) {
  const today = new Date();
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState((today.getDay() + 6) % 7);

  const monday = addDays(mondayOf(today), offset * 7);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));

  const slotsFor = (i: number): Slot[] => {
    if (!inSession(term, days[i])) return [];
    const dow = i + 1;
    return [
      ...classes
        .filter((c) => c.day_of_week === dow)
        .map((c) => ({ key: c.id, start: c.start_time, end: c.end_time, title: `${c.subject_code} · ${c.subject_name}`, sub: viewer === 'student' ? `${c.room} · ${c.instructor_name}` : `${c.section_name} · ${c.room}`, extra: false })),
      ...extras
        .filter((e) => e.day_of_week === dow)
        .map((e) => ({ key: `x${e.id}`, start: e.start_time, end: e.end_time, title: e.title, sub: [e.section && `Section ${e.section}`, e.room].filter(Boolean).join(' · '), extra: true })),
    ].sort((a, b) => a.start.localeCompare(b.start));
  };
  const weekSlots = days.map((_, i) => slotsFor(i));
  const total = weekSlots.reduce((n, s) => n + s.length, 0);
  const daySlots = weekSlots[picked];

  const label = offset === 0 ? 'This week' : offset === 1 ? 'Next week' : offset === -1 ? 'Last week' : `${md(monday)} week`;
  const semWeek =
    term?.semester_start && inSession(term, addDays(monday, 6)) && termPhase(term, monday) !== 'upcoming'
      ? Math.floor((monday.getTime() - mondayOf(localDay(term.semester_start)).getTime()) / (7 * DAY_MS)) + 1
      : null;

  const go = (n: number) => {
    setOffset(offset + n);
    setPicked(0);
  };
  const goToday = () => {
    setOffset(0);
    setPicked((today.getDay() + 6) % 7);
  };

  return (
    <Card style={{ gap: 12 }}>
      <Row>
        <Pressable onPress={() => go(-1)} hitSlop={10} accessibilityLabel="Previous week" style={styles.navBtn}>
          <Ionicons name="chevron-back" size={18} color={colors.primary} />
        </Pressable>
        <Pressable onPress={goToday} style={{ flex: 1, alignItems: 'center' }} accessibilityLabel="Go to this week">
          <H2>{label}</H2>
          <Caption>
            {md(days[0])} – {md(days[6])}
            {semWeek ? ` · Week ${semWeek}` : ''} · {total} {total === 1 ? 'class' : 'classes'}
          </Caption>
        </Pressable>
        <Pressable onPress={() => go(1)} hitSlop={10} accessibilityLabel="Next week" style={styles.navBtn}>
          <Ionicons name="chevron-forward" size={18} color={colors.primary} />
        </Pressable>
      </Row>

      <View style={styles.strip}>
        {days.map((d, i) => {
          const on = i === picked;
          const isToday = sameDay(d, today);
          return (
            <Pressable key={i} onPress={() => setPicked(i)} style={[styles.day, on && styles.dayOn]} accessibilityLabel={`${DAYS[i]} ${md(d)}`}>
              <Text style={[styles.dayName, on && { color: colors.onPrimary }]}>{DAY_SHORT[i]}</Text>
              <Text style={[styles.dayNum, on && { color: colors.onPrimary }, !on && isToday && { color: colors.primary }]}>{d.getDate()}</Text>
              <View style={[styles.dot, !weekSlots[i].length && { opacity: 0 }, on && { backgroundColor: colors.gold }]} />
            </Pressable>
          );
        })}
      </View>

      <Label>
        {DAYS[picked]}, {md(days[picked])}
        {sameDay(days[picked], today) ? ' · Today' : ''}
      </Label>
      {daySlots.length === 0 ? (
        <Caption>{inSession(term, days[picked]) ? 'No classes on this day.' : 'No classes — outside the semester dates.'}</Caption>
      ) : (
        daySlots.map((s) => (
          <Card key={s.key} style={[styles.classCard, s.extra && { borderColor: colors.gold }]}>
            <Row style={{ alignItems: 'flex-start' }}>
              <View style={[styles.bar, s.extra && { backgroundColor: colors.gold }]} />
              <View style={{ flex: 1, gap: 2 }}>
                <Caption style={{ fontWeight: '800', color: colors.primary }}>
                  {fmtTime(s.start)}–{fmtTime(s.end)}
                  {s.extra ? '  · Extra meeting' : ''}
                </Caption>
                <H2>{s.title}</H2>
                {s.sub ? <Caption>{s.sub}</Caption> : null}
              </View>
            </Row>
          </Card>
        ))
      )}
    </Card>
  );
}

const minutesOf = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
};
const fmtDuration = (mins: number) => {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
};

/**
 * The weekly timetable ("Every week"): one card per day (badge, day name, number of classes and
 * hours), then each class on a timeline: time on the left, the subject in its own colour on the right
 * with the room and the section (instructor) or the instructor (student). Fits any phone width.
 */
export function ScheduleTable({ classes, emptyBody, viewer = 'instructor' }: { classes: OfficialClass[]; emptyBody: string; viewer?: 'student' | 'instructor' }) {
  const { compact } = useLayout();
  if (!classes.length) return <Empty icon="calendar-outline" title="No official classes yet" body={emptyBody} />;
  const student = viewer === 'student';
  const todayDow = ((new Date().getDay() + 6) % 7) + 1; // Monday = 1
  const byDay = DAYS.map((day, i) => {
    const rows = classes
      .filter((c) => c.day_of_week === i + 1)
      .sort((x, y) => x.start_time.localeCompare(y.start_time) || x.section_name.localeCompare(y.section_name));
    const mins = rows.reduce((n, c) => n + minutesOf(c.end_time) - minutesOf(c.start_time), 0);
    return { day, short: DAY_SHORT[i], dow: i + 1, rows, mins };
  }).filter((d) => d.rows.length);
  const subjects = new Set(classes.map((c) => c.subject_code)).size;
  const weekMins = byDay.reduce((n, d) => n + d.mins, 0);

  return (
    <View style={styles.week}>
      <View style={styles.weekHead}>
        <Ionicons name="repeat" size={16} color={colors.primary} />
        <Text style={styles.weekHeadText}>
          {byDay.length} {byDay.length === 1 ? 'day' : 'days'} · {subjects} {subjects === 1 ? 'subject' : 'subjects'} · {fmtDuration(weekMins)} a week
        </Text>
      </View>

      {byDay.map(({ day, short, dow, rows, mins }) => {
        const isToday = dow === todayDow;
        return (
          <View key={day} style={[styles.dayCard, isToday && styles.dayCardToday]}>
            <View style={styles.dayHead} accessibilityRole="header" accessibilityLabel={`${day}${isToday ? ', today' : ''}, ${rows.length} ${rows.length === 1 ? 'class' : 'classes'}`}>
              <View style={[styles.dayBadge, isToday && styles.dayBadgeToday]}>
                <Text style={[styles.dayBadgeText, isToday && { color: colors.onPrimary }]}>{short}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.dayTitle}>{day}</Text>
                <Text style={styles.daySub}>
                  {rows.length} {rows.length === 1 ? 'class' : 'classes'} · {fmtDuration(mins)}
                </Text>
              </View>
              {isToday ? (
                <View style={styles.todayPill}>
                  <Text style={styles.todayPillText}>TODAY</Text>
                </View>
              ) : null}
            </View>

            {rows.map((c, i) => {
              const accent = accentFor(c.subject_code);
              const last = i === rows.length - 1;
              return (
                <View
                  key={c.id}
                  style={styles.slot}
                  accessible
                  accessibilityLabel={`${fmtTime(c.start_time)} to ${fmtTime(c.end_time)}, ${c.subject_code} ${c.subject_name}, room ${c.room || 'not set'}, ${student ? c.instructor_name : 'section ' + c.section_name}`}>
                  <View style={[styles.time, compact && styles.timeCompact]}>
                    <Text style={styles.timeStart}>{fmtTime(c.start_time)}</Text>
                    <Text style={styles.timeEnd}>{fmtTime(c.end_time)}</Text>
                    <Text style={styles.timeLen}>{fmtDuration(minutesOf(c.end_time) - minutesOf(c.start_time))}</Text>
                  </View>

                  <View style={styles.rail}>
                    <View style={[styles.railDot, { borderColor: accent }]} />
                    {!last ? <View style={styles.railLine} /> : null}
                  </View>

                  <View style={[styles.subject, { borderLeftColor: accent }, !last && { marginBottom: 10 }]}>
                    <View style={[styles.codePill, { backgroundColor: accent }]}>
                      <Text style={[styles.codePillText, { color: onAccent() }]}>{c.subject_code}</Text>
                    </View>
                    <Text style={styles.subjectName} numberOfLines={2}>
                      {c.subject_name}
                    </Text>
                    <View style={styles.metaRow}>
                      <View style={styles.meta}>
                        <Ionicons name="location-outline" size={13} color={colors.textSoft} />
                        <Text style={styles.metaText} numberOfLines={1}>
                          {c.room || 'No room yet'}
                        </Text>
                      </View>
                      <View style={styles.meta}>
                        <Ionicons name={student ? 'person-outline' : 'people-outline'} size={13} color={colors.textSoft} />
                        <Text style={styles.metaText} numberOfLines={1}>
                          {student ? c.instructor_name : `Section ${c.section_name}`}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        );
      })}
    </View>
  );
}

/** Weekly teaching hours for a list of classes. */
export function weeklyHours(classes: OfficialClass[]) {
  const mins = classes.reduce((n, c) => {
    const [sh, sm] = c.start_time.split(':').map(Number);
    const [eh, em] = c.end_time.split(':').map(Number);
    return n + (eh * 60 + em - (sh * 60 + sm));
  }, 0);
  return Math.round((mins / 60) * 10) / 10;
}

const styles = themed(() => {
  // Fixed columns grow with the text-size setting so times never wrap.
  const s = getA11y().scale;
  return StyleSheet.create({
  term: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.primarySoft, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10 },
  termText: { color: colors.primary, fontWeight: '700', fontSize: 13 },
  termDates: { color: colors.textSoft, fontSize: 12, marginTop: 1 },
  classCard: { borderRadius: 0, borderWidth: 1, borderColor: colors.primary, padding: 10 },
  bar: { width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: colors.primary },
  navBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  strip: { flexDirection: 'row', gap: 4 },
  day: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: radius.md, gap: 2 },
  dayOn: { backgroundColor: colors.primary },
  dayName: { fontSize: 10, fontWeight: '700', letterSpacing: 0.5, color: colors.muted },
  dayNum: { fontSize: 16, fontWeight: '800', color: colors.text },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.primary },
  week: { gap: 12 },
  weekHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 9, borderRadius: radius.md, backgroundColor: colors.primarySoft },
  weekHeadText: { flex: 1, color: colors.primary, fontSize: 13, fontWeight: '700' },
  dayCard: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 14, gap: 12, ...shadow.sm },
  dayCardToday: { borderWidth: 1.5, borderColor: colors.primary },
  dayHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dayBadge: { width: 46 * s, height: 46 * s, borderRadius: radius.md, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  dayBadgeToday: { backgroundColor: colors.primary },
  dayBadgeText: { fontSize: 13, fontWeight: '800', letterSpacing: 0.8, color: colors.primary },
  dayTitle: { fontSize: 16, fontWeight: '800', color: colors.text },
  daySub: { fontSize: 12.5, color: colors.textSoft, marginTop: 1 },
  todayPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: colors.gold },
  todayPillText: { fontSize: 10.5, fontWeight: '800', letterSpacing: 1, color: '#1D2A23' },
  slot: { flexDirection: 'row', alignItems: 'stretch' },
  // The time column grows with the text-size setting so times never wrap.
  time: { width: 64 * s, alignItems: 'flex-end', paddingTop: 2, gap: 1 },
  timeCompact: { width: 58 * s },
  timeStart: { fontSize: 13, fontWeight: '800', color: colors.text },
  timeEnd: { fontSize: 12, color: colors.textSoft },
  timeLen: { fontSize: 11, fontWeight: '700', color: colors.muted, marginTop: 2 },
  rail: { width: 22, alignItems: 'center' },
  railDot: { width: 11, height: 11, borderRadius: 6, borderWidth: 2.5, backgroundColor: colors.card, marginTop: 5 },
  railLine: { flex: 1, width: 2, backgroundColor: colors.line, marginTop: 3, borderRadius: 1 },
  subject: { flex: 1, gap: 4, paddingVertical: 10, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: colors.background, borderLeftWidth: 4 },
  codePill: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill },
  codePillText: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.4, color: '#FFFFFF' },
  subjectName: { fontSize: 14.5, fontWeight: '700', color: colors.text, lineHeight: 19 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
  metaText: { fontSize: 12.5, color: colors.textSoft, flexShrink: 1 },
  });
});
