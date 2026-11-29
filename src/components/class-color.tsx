import { StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { accentFor, themed } from '@/constants/theme';

/** Each class has its own colour (by its code), the same everywhere: schedule, announcements, lists. */
export const classColor = (code: string | null | undefined) => accentFor(code || '—');

/** Card look for this class: a thin line in the class colour across the top of the card. */
export const classStripe = (code: string | null | undefined): ViewStyle => ({ borderTopWidth: 4, borderTopColor: classColor(code) });

/** "● ITEC 116 · BSIT 4-3": a dot and the class in its colour. */
export function ClassTag({ code, section }: { code: string | null | undefined; section?: string | null }) {
  if (!code) return null;
  const c = classColor(code);
  return (
    <View style={styles.tag}>
      <View style={[styles.dot, { backgroundColor: c }]} />
      <Text style={[styles.text, { color: c }]} numberOfLines={1}>
        {[code, section].filter(Boolean).join(' · ')}
      </Text>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    tag: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', maxWidth: '100%' },
    dot: { width: 9, height: 9, borderRadius: 5 },
    text: { fontSize: 12.5, fontWeight: '800', letterSpacing: 0.3, flexShrink: 1 },
  }),
);
