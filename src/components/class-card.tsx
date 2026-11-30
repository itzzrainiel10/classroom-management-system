import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { classColor } from '@/components/class-color';
import { colors, radius, shadow, themed } from '@/constants/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** A soft tint of the class colour (#RRGGBB + alpha) for the icon tile. */
const tint = (hex: string) => (/^#[0-9a-f]{6}$/i.test(hex) ? `${hex}22` : colors.primarySoft);

/**
 * A class in a list: a tile in the class's colour, the code and section, the subject's full name and
 * a chevron; below a thin line, the counts (students, quizzes, activities). The whole card is tappable.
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
  /** Extra tag beside the code, e.g. "Waiting to upload". */
  badge?: ReactNode;
  onPress: () => void;
}) {
  const c = classColor(code);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Open ${code}${section ? ` ${section}` : ''}${title ? `, ${title}` : ''}`}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={[styles.strip, { backgroundColor: c }]} />
      <View style={styles.main}>
        <View style={[styles.tile, { backgroundColor: tint(c) }]}>
          <Ionicons name="book" size={24} color={c} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <View style={styles.topRow}>
            <Text style={styles.code} numberOfLines={1}>
              {code}
            </Text>
            {section ? (
              <View style={[styles.section, { borderColor: c }]}>
                <Text style={[styles.sectionText, { color: c }]} numberOfLines={1}>
                  {section}
                </Text>
              </View>
            ) : null}
            {badge}
          </View>
          {title ? (
            <Text style={styles.title} numberOfLines={2}>
              {title}
            </Text>
          ) : null}
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.muted} />
      </View>
      {stats.length ? (
        <View style={styles.stats}>
          {stats.map((s, i) => (
            <View key={s.label} style={[styles.stat, i > 0 && styles.statDivider]}>
              <Ionicons name={s.icon} size={15} color={c} />
              <Text style={styles.statText} numberOfLines={1}>
                {s.label}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    card: { borderRadius: radius.lg, backgroundColor: colors.card, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadow.sm },
    pressed: { transform: [{ scale: 0.985 }], opacity: 0.95 },
    strip: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
    main: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 18, paddingRight: 14, paddingVertical: 14 },
    tile: { width: 52, height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
    topRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    code: { color: colors.text, fontSize: 16.5, fontWeight: '800', letterSpacing: -0.2 },
    section: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, borderWidth: 1 },
    sectionText: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.3 },
    title: { color: colors.textSoft, fontSize: 13.5, fontWeight: '600', lineHeight: 18 },
    stats: {
      flexDirection: 'row',
      alignItems: 'center',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
      backgroundColor: colors.background,
      paddingLeft: 18,
      paddingRight: 14,
      paddingVertical: 10,
    },
    stat: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minWidth: 0 },
    statDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line },
    statText: { fontSize: 12.5, fontWeight: '700', color: colors.text, flexShrink: 1 },
  }),
);
