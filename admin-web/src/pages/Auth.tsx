import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { Icon } from '../components/icons';
import { A11yMenu } from '../components/a11y';
import { Field, PasswordInput } from '../components/ui';
import { ANDROID_APK_URL } from '../services/app-download';
import { LOGIN_URL, useAuth } from '../services/auth';
import { PASSWORD_RULE, passwordOk, useRecoverySession } from '../services/recovery';
import { supabase } from '../services/supabase';

/**
 * Sign-in layout (CvSU design): campus photo on the left with the seal and name, "Learn • Engage •
 * Achieve", the tagline and three highlights; on the right a light campus background with the
 * sign-in card and the campus line at the bottom. Phones: slim photo bar, card, campus line.
 */
function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="cv">
      <div className="auth-a11y">
        <A11yMenu />
      </div>
      <aside className="cv-hero">
        <div className="cv-brand">
          <img src={`${import.meta.env.BASE_URL}seal.png`} alt="Cavite State University seal" />
          <span className="cv-divider" aria-hidden />
          <div>
            <b>Cavite State University</b>
            <small>Classroom Management System</small>
          </div>
        </div>
        <div className="cv-pitch">
          <p className="cv-words">
            Truth <i>•</i> Integrity <i>•</i> Excellence <i>•</i> Service
          </p>
          <svg className="cv-swoosh" viewBox="0 0 500 24" preserveAspectRatio="none" aria-hidden>
            <path d="M2 20 C 140 4, 330 2, 498 10 C 330 8, 150 12, 2 22 Z" />
          </svg>
          <p className="cv-tagline">
            Your academic journey,
            <br />
            made easier.
          </p>
        </div>
        {/* The mobile app (Android), at the bottom of the photo side. */}
        <a className="app-download cv-download" href={ANDROID_APK_URL} download aria-label="Download the CvSU CMS mobile app for Android">
            <span className="app-download-icon">
              <Icon name="android" size={19} strokeWidth={1.8} />
            </span>
            <span className="app-download-text">
              <small>Download the app for</small>
              <b>Android</b>
            </span>
            <Icon name="download" size={15} />
          </a>
      </aside>
      <main className="cv-main">
        <div className="cv-stack">
          {children}
          {/* Phones: the photo side is a slim bar, so the app badge sits under the card. */}
          <a className="app-download cv-download-phone" href={ANDROID_APK_URL} download aria-label="Download the CvSU CMS mobile app for Android">
            <span className="app-download-icon">
              <Icon name="android" size={19} strokeWidth={1.8} />
            </span>
            <span className="app-download-text">
              <small>Download the app for</small>
              <b>Android</b>
            </span>
            <Icon name="download" size={15} />
          </a>
        </div>
        <footer className="cv-foot">
          <span aria-hidden />
          Cavite State University
          <span aria-hidden />
        </footer>
      </main>
    </div>
  );
}

function Notice({ msg }: { msg: { text: string; ok: boolean } | null }) {
  if (!msg) return null;
  return (
    <div className={`note ${msg.ok ? '' : 'red'}`}>
      <Icon name={msg.ok ? 'mail' : 'alert'} />
      <div>{msg.text}</div>
    </div>
  );
}

/**
 * /admin/login — there is no separate admin sign-in any more: administrators use the shared sign-in
 * page on the Instructor website, which sends them back here already signed in (#handoff).
 */
export function SignIn() {
  const { status } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (status === 'signed-in') navigate('/admin/dashboard', { replace: true });
    else if (status === 'signed-out') window.location.replace(LOGIN_URL);
  }, [status, navigate]);

  return (
    <AuthLayout>
      <div className="auth-card">
        <h2>{status === 'signed-in' ? 'Opening the dashboard…' : 'Opening the sign-in page…'}</h2>
        <p className="lead">
          Administrators and instructors use the same{' '}
          <a className="link" href={LOGIN_URL}>
            sign-in page
          </a>
          .
        </p>
      </div>
    </AuthLayout>
  );
}

/** Opened from the reset email: set a new password. */
export function ResetPassword() {
  const navigate = useNavigate();
  const link = useRecoverySession();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passwordOk(pw)) return setMsg({ text: PASSWORD_RULE, ok: false });
    if (pw !== pw2) return setMsg({ text: 'The two passwords don’t match.', ok: false });
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) {
      const text = /session/i.test(error.message)
        ? 'This reset link has expired. Go back to sign in and request a new one.'
        : /different from the old/i.test(error.message)
          ? 'Choose a password different from your old one.'
          : error.message;
      return setMsg({ text, ok: false });
    }
    setMsg({ text: 'Password updated. Taking you to the dashboard…', ok: true });
    setTimeout(() => navigate('/admin/dashboard', { replace: true }), 1200);
  };

  if (link.phase !== 'ready') {
    return (
      <AuthLayout>
        <div className="auth-card">
          <h2>{link.phase === 'checking' ? 'Checking your reset link…' : 'Reset link problem'}</h2>
          {link.phase === 'invalid' ? <Notice msg={{ text: link.reason, ok: false }} /> : <p className="lead">One moment.</p>}
          {link.phase === 'invalid' ? (
            <button type="button" className="btn btn-primary btn-block" onClick={() => window.location.replace(LOGIN_URL)}>
              Back to sign in
            </button>
          ) : null}
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form className="auth-card" onSubmit={submit}>
        <h2>Set a new password</h2>
        <p className="lead">Choose a new password for your administrator account. It also works in the mobile app.</p>
        <Field label="New password" required hint="At least 8 characters, with letters and numbers.">
          <PasswordInput autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
        <Field label="Confirm new password" required>
          <PasswordInput autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        </Field>
        <Notice msg={msg} />
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Saving…' : 'Save password'}
        </button>
      </form>
    </AuthLayout>
  );
}

