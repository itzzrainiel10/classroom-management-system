import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { SESSION_KEY, supabase } from './supabase';

/**
 * Address of the Admin website. Administrators sign in on this website's /login and are sent there.
 * Online it shares this website's address (vercel.json passes /admin/… on to it); on this computer it
 * runs on its own port.
 */
const LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
export const ADMIN_SITE =
  (import.meta.env.VITE_ADMIN_SITE_URL as string | undefined) ?? (LOCAL ? `${window.location.protocol}//${window.location.hostname}:5173` : window.location.origin);

/** Only CvSU email addresses can create accounts (the database enforces it too: hook_before_user_created). */
export const CVSU_EMAIL = /^[^\s@]+@cvsu\.edu\.ph$/i;
export const CVSU_ONLY = 'Use your CvSU email address (@cvsu.edu.ph). Only CvSU accounts can sign up.';

/** Instructor application state, read from the database (never from the browser). */
export type InstructorStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

type Account = {
  isAdmin: boolean;
  /** True only for an active account with the instructor role and an approved application (is_approved_instructor). */
  isInstructor: boolean;
  instructorStatus: InstructorStatus | null;
  /** Rejection / suspension reason from the administrator. */
  instructorReason: string;
  accountSuspended: boolean;
  /** Administrator's reason when the whole account is suspended. */
  accountReason: string;
  name: string;
};
const NONE: Account = { isAdmin: false, isInstructor: false, instructorStatus: null, instructorReason: '', accountSuspended: false, accountReason: '', name: '' };

type AuthValue = Account & {
  status: 'loading' | 'signed-out' | 'signed-in';
  session: Session | null;
  email: string;
  /** Returns an error message, or null when signed in as an approved instructor or an administrator. */
  signIn: (email: string, password: string) => Promise<string | null>;
  signInWithGoogle: () => Promise<string | null>;
  sendReset: (email: string) => Promise<string | null>;
  reload: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

/**
 * A brand-new Google account on this website has no role yet: it becomes an instructor applicant
 * (pending), so an administrator sees it in Applications & Renewals. Students and admins are untouched.
 */
async function loadAccount(s: Session): Promise<Account> {
  const a = await readAccount(s);
  if (!a.isAdmin && !a.isInstructor && a.instructorStatus === null && s.user.app_metadata?.provider === 'google') {
    const claimed = await supabase.rpc('claim_role', { _role: 'instructor' });
    if (!claimed.error) return readAccount(s);
  }
  return a;
}

async function readAccount(s: Session): Promise<Account> {
  const [admin, teaches, profile, application] = await Promise.all([
    supabase.rpc('is_admin'),
    supabase.rpc('is_approved_instructor', { _user_id: s.user.id }),
    supabase.from('profiles').select('full_name, status, suspension_reason').eq('id', s.user.id).maybeSingle(),
    supabase.from('instructor_profiles').select('status, rejection_reason').eq('user_id', s.user.id).maybeSingle(),
  ]);
  const accountSuspended = profile.data?.status === 'suspended';
  return {
    isAdmin: admin.data === true,
    isInstructor: teaches.data === true && !accountSuspended,
    instructorStatus: (application.data?.status as InstructorStatus | undefined) ?? null,
    instructorReason: application.data?.rejection_reason ?? '',
    accountSuspended,
    accountReason: profile.data?.suspension_reason ?? '',
    name: profile.data?.full_name || String(s.user.user_metadata?.full_name ?? '') || s.user.email || '',
  };
}

/** Why an account can't use the Instructor website, or null if it can. */
export function instructorBlock(a: Pick<Account, 'isAdmin' | 'isInstructor' | 'instructorStatus' | 'instructorReason' | 'accountSuspended' | 'accountReason'>): string | null {
  if (a.accountSuspended) return `This account has been suspended.${a.accountReason ? ` Reason: ${a.accountReason}.` : ''} Please contact your administrator.`;
  if (a.isInstructor) return null;
  switch (a.instructorStatus) {
    case 'pending':
      return 'Your instructor application is awaiting administrator approval. You can sign in here once it is approved.';
    case 'rejected':
      return `Your instructor application was not approved.${a.instructorReason ? ` Reason: ${a.instructorReason}` : ''} You can update and resend it in the mobile app.`;
    case 'suspended':
      return `Your instructor access is suspended.${a.instructorReason ? ` Reason: ${a.instructorReason}` : ''} Please contact your administrator.`;
    default:
      return a.isAdmin
        ? `Administrator accounts use the Admin website (${ADMIN_SITE}).`
        : 'This account is not an instructor account. Register as an instructor first.';
  }
}

/**
 * Sends a signed-in administrator to the Admin website, already signed in there.
 * The two websites are separate browser origins, so the session is handed over once in the URL
 * fragment (a fragment is never sent to a server; the Admin website removes it from the address bar
 * at once and trades it for its own fresh session). This website then just forgets the session:
 * a server sign-out here would also end the session that was handed over.
 */
export function openAdminSite(session: Session) {
  localStorage.removeItem(SESSION_KEY);
  window.location.replace(`${ADMIN_SITE}/admin/login#handoff=${encodeURIComponent(session.refresh_token)}`);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [account, setAccount] = useState<Account>(NONE);
  const [ready, setReady] = useState(false);

  // Session and role are published together, so no page sees "signed in" without knowing the role.
  const apply = async (s: Session | null) => {
    const a = s ? await loadAccount(s) : NONE;
    setSession(s);
    setAccount(a);
    setReady(true);
  };

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (alive) void apply(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'TOKEN_REFRESHED') return setSession(s);
      if (event === 'SIGNED_IN' || event === 'PASSWORD_RECOVERY' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') setTimeout(() => alive && void apply(s), 0);
    });
    // Back on this tab: re-check the account (e.g. suspended meanwhile → the sign-in page explains why).
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void supabase.auth.getSession().then(({ data: d }) => alive && d.session && void apply(d.session));
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      data.subscription.unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const value: AuthValue = {
    status: !ready ? 'loading' : session ? 'signed-in' : 'signed-out',
    session,
    ...account,
    email: session?.user.email ?? '',
    async signIn(email, password) {
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (error) {
        if (error.message === 'Invalid login credentials') return 'Wrong email or password.';
        if (/email not confirmed/i.test(error.message)) return 'Verify your email first: click Register here and sign up again with the same email to get a new 6-digit code.';
        return error.message;
      }
      const a = await loadAccount(data.session);
      // One sign-in page for everyone: the sign-in page passes administrators on to the Admin website.
      if (a.isAdmin && !a.accountSuspended) return null;
      const why = instructorBlock(a);
      if (why) {
        await supabase.auth.signOut({ scope: 'local' });
        return why;
      }
      return null;
    },
    async signInWithGoogle() {
      // Comes back to /login, which opens the dashboard for approved instructors and explains why otherwise.
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}/login`, queryParams: { prompt: 'select_account', hd: 'cvsu.edu.ph' } },
      });
      return error?.message ?? null;
    },
    async sendReset(email) {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: `${window.location.origin}/reset-password` });
      return error?.message ?? null;
    },
    async reload() {
      const { data } = await supabase.auth.getSession();
      await apply(data.session);
    },
    async signOut() {
      // 'local' ends only this browser's instructor session.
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
