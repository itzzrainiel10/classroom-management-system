import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';

import { colors, themed } from '@/constants/theme';

/** Numbered steps, e.g. 1 Email · 2 Verify code · 3 New password. Done steps get a check. */
export function StepDots({ steps, at }: { steps: readonly string[]; at: number }) {
  return (
    <View style={styles.steps} accessibilityLabel={`Step ${at + 1} of ${steps.length}: ${steps[at]}`}>
      {steps.map((s, i) => (
        <View key={s} style={styles.item}>
          <View style={[styles.dot, i <= at && styles.dotOn]}>
            {i < at ? <Ionicons name="checkmark" size={13} color={colors.onPrimary} /> : <Text style={[styles.num, i <= at && { color: colors.onPrimary }]}>{i + 1}</Text>}
          </View>
          <Text style={[styles.label, i === at && { color: colors.primary, fontWeight: '800' }]} numberOfLines={1}>
            {s}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    steps: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
    item: { flex: 1, alignItems: 'center', gap: 6 },
    dot: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.line },
    dotOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    num: { fontSize: 12, fontWeight: '800', color: colors.textSoft },
    label: { fontSize: 11.5, fontWeight: '600', color: colors.textSoft },
  }),
);
