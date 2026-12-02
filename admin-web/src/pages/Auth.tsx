import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { GoogleLogo, Icon } from '../components/icons';
import { A11yMenu } from '../components/a11y';
import { Field, IconInput, PasswordInput } from '../components/ui';
import { ANDROID_APK_URL } from '../services/app-download';
import { INSTRUCTOR_SITE, NOT_ADMIN, useAuth } from '../services/auth';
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
          <img src="/seal.png" alt="Cavite State University seal" />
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

/** /admin/login — administrators only. */
export function SignIn() {
  const { status, isAdmin, signIn, signInWithGoogle, sendReset, rejectNonAdmin } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'pw' | 'google' | 'reset' | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [mode, setMode] = useState<'in' | 'code'>('in');

  useEffect(() => {
    // While entering the reset code the account is briefly signed in to save the new password.
    if (status !== 'signed-in' || mode === 'code') return;
    if (isAdmin) navigate('/admin/dashboard', { replace: true });
    else {
      // e.g. came back from Google with an account that isn't an administrator
      void rejectNonAdmin();
      setMsg({ text: NOT_ADMIN, ok: false });
    }
  }, [status, isAdmin, navigate, rejectNonAdmin, mode]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.includes('@')) return setMsg({ text: 'Enter your admin email.', ok: false });
    if (!password) return setMsg({ text: 'Enter your password.', ok: false });
    setBusy('pw');
    setMsg(null);
    const err = await signIn(email, password);
    setBusy(null);
    if (err) setMsg({ text: err, ok: false });
  };

  const reset = async () => {
    if (!email.includes('@')) return setMsg({ text: 'Type your email above first, then click “Forgot password?”.', ok: false });
    setBusy('reset');
    const err = await sendReset(email);
    setBusy(null);
    if (err) return setMsg({ text: err, ok: false });
    setMsg(null);
    setMode('code');
  };

  if (mode === 'code') {
    return (
      <AuthLayout>
        <ResetWithCode
          email={email}
          onResend={() => sendReset(email)}
          onCancel={() => setMode('in')}
          onDone={() => {
            setMsg({ text: 'Password updated. Signing you in…', ok: true });
            setMode('in');
          }}
        />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form className="auth-card signin-card" onSubmit={submit}>
        <span className="signin-cap" aria-hidden>
          {/* Graduation cap: green cap, yellow tassel. */}
          <svg width={64} height={64} viewBox="0 0 64 64">
            <path d="M15 30v11c0 5.5 7.6 9.5 17 9.5s17-4 17-9.5V30l-17 8z" fill="#0b3d26" />
            <path d="M32 9 62 23 32 37 2 23z" fill="#14593a" />
            <path d="M32 23 52 29v15" fill="none" stroke="#f2c94c" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
            <circle cx={32} cy={23} r={2.6} fill="#f2c94c" />
            <path d="M49.2 44h5.6l1.2 7h-8z" fill="#f2c94c" />
          </svg>
        </span>
        <h2>Administrator Sign In</h2>
        <p className="lead">
          For CvSU administrators only. Instructors use the{' '}
          <a className="link" href={INSTRUCTOR_SITE}>
            Instructor website
          </a>
          .
        </p>
        <Field label="Admin Email">
          <IconInput icon="mail" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@cvsu.edu.ph" />
        </Field>
        <Field label="Password">
          <PasswordInput icon="lock" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" />
        </Field>
        <div className="signin-forgot">
          <button type="button" className="link" onClick={() => void reset()} disabled={busy === 'reset'}>
            Forgot password? <Icon name="external" size={13} />
          </button>
        </div>
        <Notice msg={msg} />
        <button className="btn btn-primary btn-block signin-submit" disabled={!!busy}>
          <Icon name="login" size={18} /> {busy === 'pw' ? 'Signing in…' : 'Sign In'}
        </button>
        <div className="or">OR</div>
        <button
          type="button"
          className="btn btn-secondary btn-block"
          disabled={!!busy}
          onClick={async () => {
            setBusy('google');
            const err = await signInWithGoogle();
            if (err) {
              setBusy(null);
              setMsg({ text: err, ok: false });
            }
          }}>
          <GoogleLogo /> Continue with Google
        </button>
      </form>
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
            <button type="button" className="btn btn-primary btn-block" onClick={() => navigate('/admin/login', { replace: true })}>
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

/**
 * Second step of "Forgot password?": type the 6-digit code from the email and choose a new password.
 * (The email also has a link; the code works even when the link can't be opened.)
 */
function ResetWithCode({ email, onCancel, onDone, onResend }: { email: string; onCancel: () => void; onDone: () => void; onResend: () => Promise<string | null> }) {
  // Step 1: the code is checked first. Step 2 (new password) opens only after a correct code.
  const [step, setStep] = useState<'code' | 'password'>('code');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>({ text: `We sent a 6-digit code to ${email}. Check your inbox (and Spam).`, ok: true });

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    const token = code.replace(/\s+/g, '');
    if (!/^\d{6,10}$/.test(token)) return setMsg({ text: 'Enter the 6-digit code from the email.', ok: false });
    setBusy(true);
    setMsg(null);
    const verified = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: 'recovery' });
    setBusy(false);
    if (verified.error) {
      return setMsg({ text: /expired|invalid/i.test(verified.error.message) ? 'That code is wrong or has expired. Check the newest email, or click “Send a new code”.' : verified.error.message, ok: false });
    }
    setStep('password');
    setMsg({ text: 'Code verified. Now choose your new password.', ok: true });
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!passwordOk(pw)) return setMsg({ text: PASSWORD_RULE, ok: false });
    if (pw !== pw2) return setMsg({ text: 'The two passwords don’t match.', ok: false });
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setMsg({ text: /different from the old/i.test(error.message) ? 'Choose a password different from your old one.' : error.message, ok: false });
    onDone();
  };

  // Leaving after a correct code but before saving: don't stay signed in without a new password.
  const cancel = async () => {
    if (step === 'password') await supabase.auth.signOut({ scope: 'local' });
    onCancel();
  };

  return (
    <form className="auth-card" onSubmit={step === 'code' ? verify : save}>
      <button type="button" className="link" onClick={() => void cancel()} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }}>
        <Icon name="arrowLeft" size={16} /> Back to sign in
      </button>
      <ol className="reset-steps" aria-label={`Step ${step === 'code' ? 1 : 2} of 2`}>
        <li className={step === 'code' ? 'on' : 'done'}>
          <span>{step === 'code' ? '1' : <Icon name="check" size={13} />}</span> Verify code
        </li>
        <li className={step === 'password' ? 'on' : ''}>
          <span>2</span> New password
        </li>
      </ol>
      <h2>{step === 'code' ? 'Enter the code' : 'Choose a new password'}</h2>
      <p className="lead">{step === 'code' ? 'Type the 6-digit code from the email to continue.' : 'Your code is correct. Type your new password twice.'}</p>
      {step === 'code' ? (
        <Field label="6-digit code" required>
          <input
            className="input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={10}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ''))}
            placeholder="123456"
            style={{ letterSpacing: '0.3em', fontWeight: 700, fontSize: 'calc(18px * var(--text-scale))' }}
            autoFocus
          />
        </Field>
      ) : (
        <>
          <Field label="New password" required hint="At least 8 characters, with letters and numbers.">
            <PasswordInput autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
          </Field>
          <Field label="Confirm new password" required>
            <PasswordInput autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          </Field>
        </>
      )}
      <Notice msg={msg} />
      <button className="btn btn-primary btn-block" disabled={busy}>
        {step === 'code' ? (busy ? 'Checking…' : 'Verify code') : busy ? 'Saving…' : 'Save new password'}
      </button>
      {step === 'code' ? (
        <p style={{ textAlign: 'center', color: 'var(--text-soft)' }}>
          No code?{' '}
          <button
            type="button"
            className="link"
            onClick={async () => {
              const err = await onResend();
              setMsg(err ? { text: err, ok: false } : { text: `A new code was sent to ${email}. Use the newest email.`, ok: true });
            }}>
            Send a new code
          </button>
        </p>
      ) : null}
    </form>
  );
}
