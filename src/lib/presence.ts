// "Online" / "Active 5 min ago" for the people you message (see migration user_presence).
// While the app is open and in front, it says "I'm here" every 45 s; someone counts as online when
// that happened in the last 90 s. Leaving the app says it once more, so "Active …" starts then.
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { useAuth } from './auth';
import { supabase } from './supabase';

const BEAT_MS = 45_000;
const ONLINE_MS = 90_000;
const REFRESH_MS = 30_000;

async function touch() {
  if (!supabase) return;
  try {
    await supabase.rpc('touch_presence');
  } catch {
    /* offline: the next beat tries again */
  }
}

/** Keeps the signed-in person marked as active while the app is open (mount once, at the root). */
export function PresenceHeartbeat() {
  const { status } = useAuth();
  useEffect(() => {
    if (status !== 'signed-in') return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      void touch();
      if (!timer) timer = setInterval(() => void touch(), BEAT_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    if (AppState.currentState === 'active') start();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') start();
      else {
        // Leaving the app: last active = now.
        void touch();
        stop();
      }
    });
    return () => {
      stop();
      sub.remove();
    };
  }, [status]);
  return null;
}

/** Online = active in the last 90 seconds. */
export const isOnline = (lastSeen: string | null | undefined) => !!lastSeen && Date.now() - new Date(lastSeen).getTime() < ONLINE_MS;

/** "Active just now", "Active 5 min ago", "Active 2 hr ago", "Active yesterday", "Active Nov 20". */
export function activeAgo(lastSeen: string | null | undefined) {
  if (!lastSeen) return '';
  const mins = Math.floor((Date.now() - new Date(lastSeen).getTime()) / 60000);
  if (mins < 1) return 'Active just now';
  if (mins < 60) return `Active ${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Active ${hrs} hr${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'Active yesterday';
  if (days < 7) return `Active ${days} days ago`;
  return `Active ${new Date(lastSeen).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/**
 * When each person you share a conversation with was last active: user id → time (or null).
 * Refreshes every 30 s while the screen is open, so "Online" and "Active … ago" stay current.
 */
export function useContactsPresence() {
  const [map, setMap] = useState<Map<string, string | null>>(new Map());
  const [, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (!supabase) return;
      const { data, error } = await supabase.rpc('my_contacts_presence');
      if (!alive || error || !Array.isArray(data)) return;
      setMap(new Map((data as { user_id: string; last_seen_at: string | null }[]).map((r) => [r.user_id, r.last_seen_at])));
    };
    void load();
    const t = setInterval(() => {
      void load();
      setTick((n) => n + 1); // re-render so "5 min ago" moves on even without new data
    }, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return map;
}
