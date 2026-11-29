import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { cacheGet, cacheSet } from '@/lib/offline';

export type SeenKind = 'classes' | 'quizzes' | 'assignments' | 'announcements';
const key = (kind: SeenKind) => `seen:${kind}`;

/**
 * Which quizzes / assignments / announcements the student has already seen (kept on the phone,
 * per account). The dashboard shows "N new" for the rest; opening the screen marks them seen.
 */
export function useSeen(kind: SeenKind) {
  const [seen, setSeen] = useState<Set<string> | null>(null);
  const load = useCallback(() => {
    cacheGet<string[]>(key(kind)).then((c) => setSeen(new Set(c?.value ?? [])));
  }, [kind]);
  // Reload when the screen comes back into view (e.g. back on the dashboard after opening Quizzes).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );
  const newCount = useCallback((ids: string[]) => (seen ? ids.filter((id) => !seen.has(id)).length : 0), [seen]);
  return { seen, newCount };
}

/** Marks everything currently listed on a screen as seen. */
export function useMarkSeen(kind: SeenKind, ids: string[] | undefined) {
  const last = useRef('');
  useEffect(() => {
    if (!ids?.length) return;
    const sig = ids.join(',');
    if (sig === last.current) return;
    last.current = sig;
    void (async () => {
      const prev = (await cacheGet<string[]>(key(kind)))?.value ?? [];
      const merged = [...new Set([...prev, ...ids])].slice(-2000);
      await cacheSet(key(kind), merged);
    })();
  }, [kind, ids]);
}
