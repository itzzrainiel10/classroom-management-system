import Ionicons from '@expo/vector-icons/Ionicons';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { IconName } from '@/components/ui';
import { colors, themed } from '@/constants/theme';

export type MenuItem = { label: string; icon: IconName; onPress: () => void; danger?: boolean };

/** A "⋮" menu that slides up from the bottom (any number of actions, unlike Android alerts). */
export function MenuSheet({ visible, title, items, onClose }: { visible: boolean; title?: string; items: MenuItem[]; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close menu">
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 10 }]}>
          {title ? (
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
          {items.map((it) => (
            <Pressable
              key={it.label}
              onPress={() => {
                onClose();
                it.onPress();
              }}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.primarySoft }]}
              accessibilityRole="button">
              <Ionicons name={it.icon} size={21} color={it.danger ? colors.danger : colors.primary} />
              <Text style={[styles.label, it.danger && { color: colors.danger }]}>{it.label}</Text>
            </Pressable>
          ))}
          <Pressable onPress={onClose} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.primarySoft }]} accessibilityRole="button">
            <Ionicons name="close" size={21} color={colors.textSoft} />
            <Text style={styles.label}>Cancel</Text>
          </Pressable>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.card, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 10, paddingHorizontal: 10, width: '100%', maxWidth: 560, alignSelf: 'center' },
    title: { fontSize: 13, fontWeight: '800', color: colors.textSoft, paddingHorizontal: 12, paddingVertical: 8 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, paddingHorizontal: 12, borderRadius: 12 },
    label: { fontSize: 16, fontWeight: '700', color: colors.text },
  }),
);
