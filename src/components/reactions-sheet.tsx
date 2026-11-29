import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { colors, radius, themed } from '@/constants/theme';
import { useLayout } from '@/lib/responsive';

export type Reactor = { userId: string; name: string; emoji: string; mine?: boolean };

/** Sorts reactors: you first, then by name. */
export const sortReactors = (list: Reactor[]) => [...list].sort((a, b) => Number(!!b.mine) - Number(!!a.mine) || a.name.localeCompare(b.name));

/** "Who reacted" sheet, like Messenger: tabs per emoji (All, ❤️ 2, 👍 1…) and one row per person. */
export function ReactionsSheet({ reactors, onClose }: { reactors: Reactor[] | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { height } = useLayout();
  const [filter, setFilter] = useState<string | null>(null);
  const list = sortReactors(reactors ?? []);
  const counts = list.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.emoji]: (acc[r.emoji] ?? 0) + 1 }), {});
  const shown = filter ? list.filter((r) => r.emoji === filter) : list;
  const close = () => {
    setFilter(null);
    onClose();
  };

  return (
    <Modal visible={!!reactors} transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close reactions">
        <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]} onPress={() => undefined}>
          <View style={styles.grip} />
          <Text style={styles.title}>Reactions</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
            <Tab label={`All ${list.length}`} on={!filter} onPress={() => setFilter(null)} />
            {Object.entries(counts).map(([emoji, n]) => (
              <Tab key={emoji} label={`${emoji} ${n}`} on={filter === emoji} onPress={() => setFilter(emoji)} />
            ))}
          </ScrollView>
          <ScrollView style={{ maxHeight: Math.min(420, height * 0.5) }}>
            {shown.map((r) => (
              <View key={r.userId} style={styles.row} accessible accessibilityLabel={`${r.name} reacted ${r.emoji}`}>
                <Avatar name={r.name} size={36} />
                <Text style={styles.name} numberOfLines={1}>
                  {r.name}
                </Text>
                <Text style={styles.emoji}>{r.emoji}</Text>
              </View>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Tab({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.tab, on && styles.tabOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
      <Text style={[styles.tabText, on && { color: colors.primary }]}>{label}</Text>
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.card, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 8, paddingHorizontal: 16, gap: 10, width: '100%', maxWidth: 560, alignSelf: 'center' },
    grip: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line },
    title: { fontSize: 17, fontWeight: '800', color: colors.text },
    tabs: { gap: 8 },
    tab: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.line },
    tabOn: { backgroundColor: colors.primarySoft, borderColor: colors.primarySoft },
    tabText: { fontSize: 14, fontWeight: '700', color: colors.textSoft },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },
    name: { flex: 1, fontSize: 15.5, fontWeight: '700', color: colors.text },
    emoji: { fontSize: 22 },
  }),
);
