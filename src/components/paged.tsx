import Ionicons from '@expo/vector-icons/Ionicons';
import { Fragment, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, shadow, themed } from '@/constants/theme';

/**
 * A list shown 10 at a time, with "Showing 11–20 of 34" and Prev / Next under it (only when there
 * is more than one page). Goes back to page 1 when `resetKey` changes (e.g. another tab or filter).
 *   <Paged items={students} noun="students" render={(s, i, last) => <ListItem … last={last} />} wrap={(c) => <ListCard>{c}</ListCard>} />
 */
export function Paged<T>({
  items,
  render,
  noun = 'items',
  size = 10,
  resetKey = null,
  wrap,
}: {
  items: T[];
  render: (item: T, index: number, last: boolean) => ReactNode;
  noun?: string;
  size?: number;
  resetKey?: unknown;
  /** Wraps the shown items, e.g. in a ListCard. */
  wrap?: (children: ReactNode) => ReactNode;
}) {
  const [page, setPage] = useState(0);
  const [key, setKey] = useState(resetKey);
  if (key !== resetKey) {
    setKey(resetKey);
    setPage(0);
  }
  const pages = Math.max(1, Math.ceil(items.length / size));
  const cur = Math.min(page, pages - 1); // stays in range when the list shrinks
  const shown = items.slice(cur * size, cur * size + size);
  const body = shown.map((item, i) => <Fragment key={i}>{render(item, cur * size + i, i === shown.length - 1)}</Fragment>);
  return (
    <>
      {wrap ? wrap(body) : body}
      {pages > 1 ? <Pager page={cur} pages={pages} total={items.length} size={size} noun={noun} onPage={setPage} /> : null}
    </>
  );
}

/** Page numbers with gaps: 1 … 4 5 6 … 12 (0-based; "gap" for …). */
function pageList(page: number, pages: number): (number | 'gap')[] {
  const want = new Set([0, pages - 1, page - 1, page, page + 1]);
  const out: (number | 'gap')[] = [];
  for (let i = 0; i < pages; i++) {
    if (want.has(i)) out.push(i);
    else if (out[out.length - 1] !== 'gap') out.push('gap');
  }
  return out;
}

/** "Showing 11–20 of 34 students", then a rounded bar: ‹  1 … 4 [5] 6 … 12  › */
function Pager({ page, pages, total, size, noun, onPage }: { page: number; pages: number; total: number; size: number; noun: string; onPage: (p: number) => void }) {
  const from = page * size + 1;
  const to = Math.min(total, from + size - 1);
  return (
    <View style={styles.wrap}>
      <Text style={styles.info}>
        Showing <Text style={styles.infoStrong}>{from}–{to}</Text> of <Text style={styles.infoStrong}>{total}</Text> {noun}
      </Text>
      <View style={styles.bar} accessibilityRole="toolbar" accessibilityLabel={`Page ${page + 1} of ${pages}`}>
        <Arrow icon="chevron-back" label="Previous page" disabled={page === 0} onPress={() => onPage(page - 1)} />
        <View style={styles.nums}>
          {pageList(page, pages).map((p, i) =>
            p === 'gap' ? (
              <Text key={`g${i}`} style={styles.gap}>
                …
              </Text>
            ) : (
              <Pressable
                key={p}
                onPress={() => onPage(p)}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={`Page ${p + 1}`}
                accessibilityState={{ selected: p === page }}
                style={({ pressed }) => [styles.num, p === page && styles.numOn, pressed && p !== page && { backgroundColor: colors.primarySoft }]}>
                <Text style={[styles.numText, p === page && styles.numTextOn]}>{p + 1}</Text>
              </Pressable>
            ),
          )}
        </View>
        <Arrow icon="chevron-forward" label="Next page" disabled={page >= pages - 1} onPress={() => onPage(page + 1)} />
      </View>
    </View>
  );
}

function Arrow({ icon, label, disabled, onPress }: { icon: 'chevron-back' | 'chevron-forward'; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.arrow, disabled && { opacity: 0.3 }, pressed && { backgroundColor: colors.primaryDark }]}>
      <Ionicons name={icon} size={18} color={colors.onPrimary} />
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    wrap: { alignItems: 'center', gap: 8, paddingVertical: 6 },
    info: { fontSize: 12.5, color: colors.textSoft },
    infoStrong: { fontWeight: '800', color: colors.text },
    bar: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 5, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadow.sm, maxWidth: '100%' },
    nums: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 1 },
    arrow: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    num: { minWidth: 34, height: 34, paddingHorizontal: 6, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
    numOn: { backgroundColor: colors.gold },
    numText: { fontSize: 14, fontWeight: '700', color: colors.textSoft },
    numTextOn: { color: '#1D2A23', fontWeight: '800' },
    gap: { fontSize: 14, color: colors.muted, paddingHorizontal: 2 },
  }),
);
