import { StyleSheet, Text, View } from 'react-native';

import { colors, themed } from '@/constants/theme';

/** Initials in a circle, with an optional green "online" dot. */
export function Avatar({ name, size = 44, online }: { name: string; size?: number; online?: boolean }) {
  const initials =
    name
      .replace(/,/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?';
  return (
    <View style={{ width: size, height: size }}>
      <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]}>
        <Text style={[styles.text, { fontSize: size * 0.36 }]}>{initials}</Text>
      </View>
      {online ? <View style={[styles.dot, { width: size * 0.28, height: size * 0.28, borderRadius: size * 0.14 }]} accessibilityLabel="Online" /> : null}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    circle: { backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    text: { color: colors.onPrimary, fontWeight: '800' },
    dot: { position: 'absolute', right: 0, bottom: 0, backgroundColor: '#22c55e', borderWidth: 2, borderColor: colors.card },
  }),
);
