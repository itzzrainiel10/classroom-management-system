import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { HANDOFF_TOKEN, supabase } from './supabase';

/**
 * Address of the Instructor website, whose /login is the one sign-in page for instructors and administrators.
 * Online this website is normally opened through the instructor website's address (/admin/…), so it is the
 * same address; opened at its own Vercel address, it points to the instructor website's. On this computer
 * the two run on separate ports.
 */
const LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
const OWN_VERCEL_ADDRESS = 'cvsu-cms-admin.vercel.app';
export const INSTRUCTOR_SITE =
  (import.meta.env.VITE_INSTRUCTOR_SITE_URL as string | undefined) ??
  (LOCAL
    ? `${window.location.protocol}//${window.location.hostname}:5174`
    : window.location.hostname === OWN_VERCEL_ADDRESS
      ? 'https://cvsu-cms-instructor.vercel.app'
      : window.location.origin);

/** The shared sign-in page. */
export const LOGIN_URL = `${INSTRUCTOR_SITE}/login`;

type AuthValue = {
  status: 'loading' | 'signed-out' | 'signed-in';
  session: Session | null;
  /** Read from the database (is_admin()), never from the browser. */
  isAdmin: boolean;
  name: string;
  email: string;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

type Account = { isAdmin: boolean; name: string };
const NONE: Account = { isAdmin: false, name: '' };

async function loadAccount(s: Session): Promise<Account> {
  const [admin, profile] = await Promise.all([supabase.rpc('is_admin'), supabase.from('profiles').select('full_name').eq('id', s.user.id).maybeSingle()]);
  return { isAdmin: admin.data === true, name: profile.data?.full_name || String(s.user.user_metadata?.full_name ?? '') || s.user.email || '' };
}

/**
 * The session to start with: the one handed over by the shared sign-in page (traded for a fresh
 * session of this website's own), otherwise the one already saved in this browser.
 */
async function startingSession(): Promise<Session | null> {
  if (HANDOFF_TOKEN) {
    const { data } = await supabase.auth.refreshSession({ refresh_token: HANDOFF_TOKEN });
    if (data.session) return data.session;
  }
  const { data } = await supabase.auth.getSession();
  return data.session;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [account, setAccount] = useState<Account>(NONE);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    // Session and role are published together, so no page sees "signed in" without knowing the role.
    const apply = async (s: Session | null) => {
      const a = s ? await loadAccount(s) : NONE;
      if (!alive) return;
      // Only administrators keep a session on this website.
      if (s && !a.isAdmin) {
        await supabase.auth.signOut({ scope: 'local' });
        if (!alive) return;
      }
      setSession(s && a.isAdmin ? s : null);
      setAccount(a.isAdmin ? a : NONE);
      setReady(true);
    };
    void startingSession().then(apply);
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'TOKEN_REFRESHED') return setSession((cur) => (cur ? s : cur));
      if (event === 'SIGNED_IN' || event === 'PASSWORD_RECOVERY' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') setTimeout(() => void apply(s), 0);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const value: AuthValue = {
    status: !ready ? 'loading' : session ? 'signed-in' : 'signed-out',
    session,
    ...account,
    email: session?.user.email ?? '',
    async signOut() {
      // 'local' ends only this browser's admin session (not the same user's sessions elsewhere).
      await supabase.auth.signOut({ scope: 'local' });
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
