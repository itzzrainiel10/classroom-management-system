import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { colors, radius, themed } from '@/constants/theme';

/** Departments an instructor can belong to. Add more here as the campus needs them. */
export const DEPARTMENTS = ['Department of Information and Technology'] as const;

/** Labelled department dropdown for instructor sign-up, approval and renewal forms. */
export function DepartmentSelect({ value, onChange, label = 'Department' }: { value: string; onChange: (v: string) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  // An older free-text answer stays selectable so it isn't lost.
  const options: string[] = [...DEPARTMENTS];
  if (value.trim() && !options.includes(value.trim())) options.push(value.trim());

  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={value ? `Department: ${value}` : 'Select your department'}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={styles.trigger}>
        <Text style={[styles.value, !value && styles.placeholder]} numberOfLines={2}>
          {value || 'Select your department'}
        </Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSoft} />
      </Pressable>
      {open ? (
        <ScrollView style={styles.list} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {options.map((d) => {
            const on = d === value;
            return (
              <Pressable
                key={d}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  onChange(d);
                  setOpen(false);
                }}
                style={[styles.option, on && styles.optionOn]}>
                <Text style={styles.name}>{d}</Text>
                {on ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    label: { fontSize: 13, fontWeight: '700', color: colors.text },
    trigger: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 50, paddingHorizontal: 14, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
    value: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '600' },
    placeholder: { color: colors.muted, fontWeight: '500' },
    list: { maxHeight: 240, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
    option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    optionOn: { backgroundColor: colors.primarySoft },
    name: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '700' },
  }),
);
