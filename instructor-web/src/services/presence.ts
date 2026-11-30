import { useEffect, useState } from 'react';

import { supabase } from './supabase';

/**
 * Keeps the instructor marked as active (for "Online" / "Active 5 min ago" in students' Messages)
 * while this website is open in a visible tab: every 45 s, and once more when the tab is hidden.
 */
export function usePresenceHeartbeat() {
  useEffect(() => {
    const touch = () => void supabase.rpc('touch_presence').then(() => undefined, () => undefined);
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      touch();
      if (!timer) timer = setInterval(touch, 45_000);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') start();
      else {
        touch();
        stop();
      }
    };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
}

/** Online = active (app or website open) in the last 90 seconds. */
export const isOnline = (lastSeen: string | null | undefined) => !!lastSeen && Date.now() - new Date(lastSeen).getTime() < 90_000;

/** "Active just now", "Active 5 min ago", "Active 2 hrs ago", "Active yesterday", "Active Nov 20". */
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

/** When each person you share a conversation with was last active (user id → time). Refreshes every 30 s. */
export function useContactsPresence() {
  const [map, setMap] = useState<Map<string, string | null>>(new Map());
  const [, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const { data, error } = await supabase.rpc('my_contacts_presence');
      if (!alive || error || !Array.isArray(data)) return;
      setMap(new Map((data as { user_id: string; last_seen_at: string | null }[]).map((r) => [r.user_id, r.last_seen_at])));
    };
    void load();
    const t = setInterval(() => {
      void load();
      setTick((n) => n + 1); // "5 min ago" moves on even without new data
    }, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return map;
}
