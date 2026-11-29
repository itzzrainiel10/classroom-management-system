import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { classColor } from '@/components/class-color';
import { colors, onAccent, radius, shadow, themed } from '@/constants/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/**
 * A class as a big, tappable tile: a header in the class's colour (code, section, title and an
 * arrow), then counts (students, quizzes, activities) and "Open class ›". Shrinks a little when pressed.
 */
export function ClassCard({
  code,
  section,
  title,
  stats,
  badge,
  onPress,
}: {
  code: string;
  section?: string | null;
  title?: string | null;
  stats: { icon: IconName; label: string }[];
  /** Extra tag in the header, e.g. "Waiting to upload". */
  badge?: ReactNode;
  onPress: () => void;
}) {
  const c = classColor(code);
  const fg = onAccent();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Open ${code}${section ? ` ${section}` : ''}${title ? `, ${title}` : ''}`}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={[styles.head, { backgroundColor: c }]}>
        {/* Soft circles for depth. */}
        <View style={[styles.bubble, { right: -30, top: -40 }]} />
        <View style={[styles.bubble, styles.bubbleSmall, { right: 60, bottom: -36 }]} />
        <View style={{ flex: 1, gap: 4 }}>
          <View style={styles.topRow}>
            <Text style={[styles.code, { color: fg }]} numberOfLines={1}>
              {code}
            </Text>
            {section ? (
              <View style={styles.section}>
                <Text style={[styles.sectionText, { color: fg }]}>{section}</Text>
              </View>
            ) : null}
            {badge}
          </View>
          {title ? (
            <Text style={[styles.title, { color: fg }]} numberOfLines={2}>
              {title}
            </Text>
          ) : null}
        </View>
        <View style={styles.arrow}>
          <Ionicons name="arrow-forward" size={18} color={c} />
        </View>
      </View>
      <View style={styles.body}>
        <View style={styles.stats}>
          {stats.map((s) => (
            <View key={s.label} style={styles.stat}>
              <Ionicons name={s.icon} size={15} color={c} />
              <Text style={styles.statText}>{s.label}</Text>
            </View>
          ))}
        </View>
        <View style={styles.open}>
          <Text style={[styles.openText, { color: c }]}>Open class</Text>
          <Ionicons name="chevron-forward" size={15} color={c} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    card: { borderRadius: radius.xl, backgroundColor: colors.card, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadow.md },
    pressed: { transform: [{ scale: 0.98 }], opacity: 0.95 },
    head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 16, overflow: 'hidden' },
    bubble: { position: 'absolute', width: 120, height: 120, borderRadius: 60, backgroundColor: 'rgba(255,255,255,0.12)' },
    bubbleSmall: { width: 70, height: 70, borderRadius: 35 },
    topRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    code: { fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
    section: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.22)' },
    sectionText: { fontSize: 12, fontWeight: '800', letterSpacing: 0.3 },
    title: { fontSize: 14, fontWeight: '600', opacity: 0.92, lineHeight: 19 },
    arrow: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
    body: { paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
    stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    stat: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.background },
    statText: { fontSize: 12.5, fontWeight: '700', color: colors.text },
    open: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2 },
    openText: { fontSize: 13.5, fontWeight: '800' },
  }),
);
