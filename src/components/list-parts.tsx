import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, themed } from '@/constants/theme';

/** Section heading in a list: "TO DO  3  ─────". */
export function SectionHeader({ title, count }: { title: string; count?: number }) {
  return (
    <View style={styles.section} accessibilityRole="header">
      <Text style={styles.sectionText}>{title.toUpperCase()}</Text>
      {count ? (
        <View style={styles.sectionCount}>
          <Text style={styles.sectionCountText}>{count > 99 ? '99+' : count}</Text>
        </View>
      ) : null}
      <View style={styles.sectionLine} />
    </View>
  );
}

/** Round clock button that opens a screen's History (finished, read or older items). Icon only. */
export function HistoryButton({ onPress, count = 0, what = 'items' }: { onPress: () => void; count?: number; what?: string }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={`History, ${count} ${what}`}
      style={({ pressed }) => [styles.historyBtn, pressed && { opacity: 0.7 }]}>
      <Ionicons name="time-outline" size={22} color={colors.primary} />
    </Pressable>
  );
}

/** "All caught up" strip with a way into History. */
export function CaughtUp({ title, body, onHistory }: { title: string; body: string; onHistory?: () => void }) {
  const inner = (
    <>
      <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
      <View style={{ flex: 1 }}>
        <Text style={styles.caughtUpTitle}>{title}</Text>
        <Text style={styles.caughtUpBody}>{body}</Text>
      </View>
      {onHistory ? <Ionicons name="time-outline" size={20} color={colors.primary} /> : null}
    </>
  );
  return onHistory ? (
    <Pressable onPress={onHistory} accessibilityRole="button" style={({ pressed }) => [styles.caughtUp, pressed && { opacity: 0.8 }]}>
      {inner}
    </Pressable>
  ) : (
    <View style={styles.caughtUp}>{inner}</View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    section: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
    sectionText: { color: colors.textSoft, fontSize: 12, fontWeight: '800', letterSpacing: 1.2 },
    sectionCount: { minWidth: 20, paddingHorizontal: 6, height: 20, borderRadius: radius.pill, backgroundColor: colors.gold, alignItems: 'center', justifyContent: 'center' },
    sectionCountText: { color: '#1D2A23', fontSize: 11, fontWeight: '800' },
    sectionLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
    historyBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
    caughtUp: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.lg, backgroundColor: colors.primarySoft },
    caughtUpTitle: { color: colors.text, fontSize: 14.5, fontWeight: '800' },
    caughtUpBody: { color: colors.textSoft, fontSize: 13, marginTop: 1 },
  }),
);
