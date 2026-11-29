import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, themed } from '@/constants/theme';

/** True once a deadline has passed (no deadline = never). */
export const isPastDue = (dueAt: string | null | undefined) => !!dueAt && Date.now() > new Date(dueAt).getTime();

/** Posted in the last 7 days. */
export const isRecent = (iso: string) => Date.now() - new Date(iso).getTime() < 7 * 24 * 60 * 60 * 1000;

/**
 * Splits announcements (newest first) into the ones shown on top (the last 7 days, and always at
 * least the newest) and older ones for History. `keep` (e.g. opened from a notification) stays on top.
 */
export function splitRecent<T extends { id: string; created_at: string }>(list: T[], keep?: string) {
  const top = list.filter((a, i) => i === 0 || isRecent(a.created_at) || a.id === keep);
  const old = list.filter((a) => !top.includes(a));
  return { top, old };
}

/**
 * "History (12)": finished items kept out of the way. Closed by default; tap to show them.
 * `initiallyOpen` opens it, e.g. when a notification links to something inside it.
 */
export function HistorySection({ count, hint, initiallyOpen = false, children }: { count: number; hint: string; initiallyOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen);
  if (!count) return null;
  return (
    <View style={{ gap: 12 }}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`History, ${count} ${count === 1 ? 'item' : 'items'}`}
        style={({ pressed }) => [styles.head, pressed && { opacity: 0.8 }]}>
        <View style={styles.icon}>
          <Ionicons name="time-outline" size={18} color={colors.textSoft} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>
            History <Text style={styles.count}>({count})</Text>
          </Text>
          <Text style={styles.hint}>{hint}</Text>
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textSoft} />
      </Pressable>
      {open ? children : null}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    head: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.lg, backgroundColor: colors.track, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    icon: { width: 36, height: 36, borderRadius: radius.md, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    title: { fontSize: 15.5, fontWeight: '800', color: colors.text },
    count: { color: colors.textSoft, fontWeight: '700' },
    hint: { fontSize: 12.5, color: colors.textSoft, marginTop: 1 },
  }),
);
