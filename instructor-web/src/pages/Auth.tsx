import QRCode from 'qrcode';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { GoogleLogo, Icon } from '../components/icons';
import { A11yMenu } from '../components/a11y';
import { Field, IconInput, PasswordInput } from '../components/ui';
import { ANDROID_APK_URL } from '../services/app-download';
import { PhoneInput } from '../components/phone';
import { phValid } from '../services/phone';
import { CVSU_EMAIL, CVSU_ONLY, instructorBlock, openAdminSite, useAuth } from '../services/auth';
import { PASSWORD_RULE, passwordOk, useRecoverySession } from '../services/recovery';
import { supabase } from '../services/supabase';

/** QR code of the Android app's download link, drawn as crisp SVG squares (no image file, no network). */
function AppQr() {
  const qr = useMemo(() => {
    const m = QRCode.create(ANDROID_APK_URL, { errorCorrectionLevel: 'M' }).modules;
    let d = '';
    for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
    return { size: m.size, d };
  }, []);
  return (
    <svg className="cv-qr" viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`} shapeRendering="crispEdges" role="img" aria-label="QR code: download the CvSU CMS app for Android">
      <rect x={-2} y={-2} width={qr.size + 4} height={qr.size + 4} fill="#fff" />
      <path d={qr.d} fill="#0b3d26" />
    </svg>
  );
}

/**
 * Sign-in layout: campus photo on the left with the seal and name, the motto, the tagline and the app
 * QR code; on the right a white page with the sign-in card (CvSU seal on its top edge) and the campus
 * line at the bottom. Phones: slim photo bar, card, app badge, campus line.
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
        {/* The mobile app (Android), at the bottom of the photo side: scan the QR code with a phone, or click the badge. */}
        <div className="cv-download cv-app">
          <AppQr />
          <div className="cv-app-text">
            <b>Get the mobile app</b>
            <small>Scan with your phone’s camera to download it for Android.</small>
            <a className="app-download" href={ANDROID_APK_URL} download aria-label="Download the CvSU CMS mobile app for Android">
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
        </div>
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
 * /login — the one sign-in page for instructors AND administrators. Approved instructors go to their
 * dashboard, administrators are passed on to the Admin website (already signed in), and an account that
 * is both picks one. New instructors register here (application starts as Pending).
 */
export function SignIn() {
  const auth = useAuth();
  const { status, isInstructor, isAdmin, accountSuspended, session, signIn, signInWithGoogle, sendReset, signOut } = auth;
  const navigate = useNavigate();
  const [mode, setMode] = useState<'in' | 'register' | 'code' | 'choose'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'pw' | 'google' | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(() => {
    // Google sends people back here with ?error_description=… when sign-in was cancelled or failed.
    const q = new URLSearchParams(window.location.search + window.location.hash.replace(/^#/, '&'));
    const err = q.get('error_description');
    if (err) window.history.replaceState(null, '', window.location.pathname);
    if (!err) return null;
    // A new Google account that is not @cvsu.edu.ph is refused by the server (hook_before_user_created).
    if (/cvsu\.edu\.ph/i.test(err)) return { text: 'Invalid account: that Google account is not a CvSU account. Choose your @cvsu.edu.ph Google account.', ok: false };
    return { text: `Google sign-in didn’t finish: ${err}`, ok: false };
  });

  useEffect(() => {
    // While registering, the new (pending) account is briefly signed in to upload its document.
    if (status !== 'signed-in' || mode === 'register' || mode === 'code' || mode === 'choose') return;
    if (isAdmin && !accountSuspended && session) {
      if (isInstructor) setMode('choose');
      else openAdminSite(session);
      return;
    }
    if (isInstructor) {
      navigate('/dashboard', { replace: true });
      return;
    }
    const why = instructorBlock(auth);
    void signOut();
    if (why) setMsg({ text: why, ok: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, mode, isInstructor, isAdmin, accountSuspended]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.includes('@')) return setMsg({ text: 'Enter your registered email.', ok: false });
    if (!password) return setMsg({ text: 'Enter your password.', ok: false });
    setBusy('pw');
    setMsg(null);
    const err = await signIn(email, password);
    setBusy(null);
    if (err) setMsg({ text: err, ok: false });
  };

  // Opens the 3-step reset (email → verify code → new password), with the typed email filled in.
  const reset = () => {
    setMsg(null);
    setMode('code');
  };

  if (mode === 'code') {
    return (
      <AuthLayout>
        <ForgotPassword
          initialEmail={email}
          sendCode={sendReset}
          onCancel={() => setMode('in')}
          onDone={() => {
            setMsg({ text: 'Password updated. Signing you in…', ok: true });
            setMode('in');
          }}
        />
      </AuthLayout>
    );
  }

  if (mode === 'choose') {
    return (
      <AuthLayout>
        <div className="auth-card signin-card">
          <h2>Where do you want to go?</h2>
          <p className="lead">This account is both an administrator and an instructor.</p>
          <button type="button" className="btn btn-primary btn-block" onClick={() => session && openAdminSite(session)}>
            <Icon name="login" size={18} /> Admin website
          </button>
          <button type="button" className="btn btn-secondary btn-block" onClick={() => navigate('/dashboard', { replace: true })}>
            <Icon name="login" size={18} /> Instructor website
          </button>
          <button
            type="button"
            className="link"
            onClick={async () => {
              await signOut();
              setMode('in');
            }}>
            Use a different account
          </button>
        </div>
      </AuthLayout>
    );
  }

  if (mode === 'register') {
    return (
      <AuthLayout>
        <Register
          onDone={(text) => {
            setMode('in');
            setMsg({ text, ok: true });
          }}
          onCancel={() => setMode('in')}
        />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form className="auth-card signin-card" onSubmit={submit}>
        {/* Graduation cap resting on the top edge of the card (green cap, yellow tassel), then a divider. */}
        <svg className="signin-seal signin-cap-top" viewBox="0 0 64 64" aria-hidden>
          <path d="M15 30v11c0 5.5 7.6 9.5 17 9.5s17-4 17-9.5V30l-17 8z" fill="#0b3d26" />
          <path d="M32 9 62 23 32 37 2 23z" fill="#14593a" />
          <path d="M32 23 52 29v15" fill="none" stroke="#f2c94c" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={32} cy={23} r={2.6} fill="#f2c94c" />
          <path d="M49.2 44h5.6l1.2 7h-8z" fill="#f2c94c" />
        </svg>
        <div className="signin-rule" aria-hidden>
          <span />
          <i />
          <span />
        </div>
        <h2>Sign In</h2>
        <p className="lead">Access your account to continue</p>
        <Field label={<><Icon name="mail" size={18} /> Email</>}>
          <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Enter your email address" />
        </Field>
        <Field label={<><Icon name="lock" size={18} /> Password</>}>
          <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" />
        </Field>
        <div className="signin-forgot">
          <button type="button" className="link" onClick={reset}>
            Forgot password?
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
            setMsg(null);
            const err = await signInWithGoogle();
            if (err) {
              setBusy(null);
              setMsg({ text: err, ok: false });
            }
          }}>
          <GoogleLogo /> {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
        </button>
        <p className="signin-register">
          <Icon name="users" size={18} /> New instructor?{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              setMsg(null);
              setMode('register');
            }}>
            Register here <Icon name="arrowRight" size={14} />
          </button>
        </p>
      </form>
    </AuthLayout>
  );
}

/** Instructor registration: creates the account with a Pending application for an administrator to review. */
function Register({ onDone, onCancel }: { onDone: (msg: string) => void; onCancel: () => void }) {
  const [v, setV] = useState({ full_name: "", email: "", password: "", employee_id: "", department: "", contact_number: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Step 2: the email the 6-digit verification code was sent to.
  const [verifyFor, setVerifyFor] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [wait, setWait] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const set = (k: keyof typeof v, val: string) => setV({ ...v, [k]: val });

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  // Signed in (right after the email is verified): attach the document, then sign out until approval.
  const finish = async (userId: string) => {
    if (file) {
      const safe = file.name.replace(/[^\w.-]+/g, "_").slice(-80) || "proof";
      const path = `${userId}/${Date.now()}-${safe}`;
      const up = await supabase.storage.from("instructor-proofs").upload(path, file, { contentType: file.type || "application/octet-stream" });
      if (up.error) throw new Error(`Email verified, but the document didn’t upload: ${up.error.message}. You can add it later in the mobile app.`);
      const sub = await supabase.rpc("submit_instructor_application", {
        _full_name: v.full_name.trim(),
        _employee_id: v.employee_id.trim(),
        _department: v.department.trim(),
        _contact_number: v.contact_number.trim(),
        _proof_path: path,
      });
      if (sub.error) throw new Error(sub.error.message);
    }
    await supabase.auth.signOut({ scope: "local" });
    onDone("Email verified and application submitted! Its status is Pending. You can sign in here once an administrator approves it.");
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!v.full_name.trim()) return setErr("Enter your full name.");
    if (!v.email.includes("@")) return setErr("Enter your email address.");
    if (!CVSU_EMAIL.test(v.email.trim())) return setErr(CVSU_ONLY);
    if (v.password.length < 8 || !/[a-z]/i.test(v.password) || !/[0-9]/.test(v.password)) return setErr("Use at least 8 characters with letters and numbers.");
    if (!v.employee_id.trim()) return setErr("Enter your employee / faculty ID.");
    if (!v.department.trim()) return setErr("Choose your department.");
    if (!phValid(v.contact_number)) return setErr("Enter a Philippine mobile number: 10 digits after +63, starting with 9 (e.g. 917 123 4567).");
    if (file && file.size > 10 * 1024 * 1024) return setErr("The document must be 10 MB or smaller.");
    setBusy(true);
    setErr(null);
    try {
      const email = v.email.trim().toLowerCase();
      // The role sent here only opens a Pending application; the database never grants instructor access from it.
      const { data, error } = await supabase.auth.signUp({
        email,
        password: v.password,
        options: {
          data: {
            full_name: v.full_name.trim(),
            role: "instructor",
            employee_id: v.employee_id.trim(),
            department: v.department.trim(),
            contact_number: v.contact_number.trim(),
          },
        },
      });
      if (error) throw new Error(/already registered/i.test(error.message) ? "This email already has an account. Sign in instead, or use Forgot password." : error.message);
      // An email that already has an account comes back with no identities and no email is sent.
      if (data.user && !data.session && data.user.identities?.length === 0) throw new Error("This email already has an account. Sign in instead, or use Forgot password.");
      if (data.session && data.user) return await finish(data.user.id);
      // A 6-digit code was emailed: typing it proves the CvSU email is real and theirs.
      setVerifyFor(email);
      setCode("");
      setWait(60);
      setNote(`We sent a 6-digit code to ${email}. Check your inbox (and Spam).`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    const token = code.replace(/\s+/g, "");
    if (!/^\d{6,10}$/.test(token)) return setErr("Enter the 6-digit code from the email.");
    if (!verifyFor) return;
    setBusy(true);
    setErr(null);
    try {
      const { data, error } = await supabase.auth.verifyOtp({ email: verifyFor, token, type: "email" });
      if (error) throw new Error(/expired|invalid/i.test(error.message) ? "That code is wrong or has expired. Check the newest email, or send a new code." : error.message);
      if (!data.user) throw new Error("The code was accepted, but no account was returned. Try signing in.");
      await finish(data.user.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!verifyFor) return;
    setErr(null);
    const { error } = await supabase.auth.resend({ type: "signup", email: verifyFor });
    if (error) return setErr(/rate limit|security purposes/i.test(error.message) ? "Too many codes were requested. Wait a minute, then try again." : error.message);
    setWait(60);
    setNote(`A new code was sent to ${verifyFor}. Use the newest email.`);
  };

  if (verifyFor) {
    return (
      <form className="auth-card register-card register-verify" onSubmit={verify}>
        <button type="button" className="link register-back" onClick={() => { setVerifyFor(null); setErr(null); }}>
          <Icon name="arrowLeft" size={16} /> Back to the form
        </button>
        <h2>Verify your CvSU email</h2>
        <p className="lead">Type the 6-digit code we emailed to <b>{verifyFor}</b>. This proves the email is real and yours.</p>
        <Field label="6-digit code" required>
          <input
            className="input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={10}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ""))}
            placeholder="123456"
            style={{ letterSpacing: "0.3em", fontWeight: 700, fontSize: "calc(18px * var(--text-scale))" }}
            autoFocus
          />
        </Field>
        {err ? <Notice msg={{ text: err, ok: false }} /> : note ? <Notice msg={{ text: note, ok: true }} /> : null}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Checking…" : "Verify and submit"}
        </button>
        <p style={{ textAlign: "center", color: "var(--text-soft)" }}>
          No code?{" "}
          <button type="button" className="link" disabled={wait > 0} onClick={() => void resend()}>
            {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
          </button>
        </p>
      </form>
    );
  }

  return (
    <form className="auth-card register-card" onSubmit={submit}>
      <button type="button" className="link register-back" onClick={onCancel}>
        <Icon name="arrowLeft" size={16} /> Back to sign in
      </button>
      <h2>Register as instructor</h2>
      <p className="lead">An administrator verifies every instructor before this website and the mobile app open.</p>
      {/* Two columns on computers, one on phones. */}
      <div className="register-grid">
        <Field label="Full name" required>
          <input className="input" value={v.full_name} onChange={(e) => set('full_name', e.target.value)} autoComplete="name" placeholder="Juan Dela Cruz" />
        </Field>
        <Field label="Email" required>
          <input className="input" type="email" value={v.email} onChange={(e) => set('email', e.target.value)} autoComplete="email" placeholder="name@cvsu.edu.ph" />
        </Field>
        <Field label="Password" required hint="At least 8 characters, letters and numbers">
          <PasswordInput value={v.password} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Employee / faculty ID" required>
          <input className="input" value={v.employee_id} onChange={(e) => set('employee_id', e.target.value)} placeholder="CvSU-2019-0142" />
        </Field>
        <Field label="Contact number" required>
          <PhoneInput value={v.contact_number} onChange={(t) => set('contact_number', t)} />
        </Field>
        <Field label="Department" required>
          <select className="select" value={v.department} onChange={(e) => set('department', e.target.value)} aria-label="Department">
            <option value="">Select your department</option>
            <option value="Department of Information and Technology">Department of Information and Technology</option>
          </select>
        </Field>
        <div className="register-wide">
          <Field label="Supporting document (optional)" hint="Faculty ID or appointment paper · PDF or image, up to 10 MB">
            <input className="input" type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
        </div>
      </div>
      {err ? <Notice msg={{ text: err, ok: false }} /> : null}
      <button className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Submitting…' : 'Submit application'}
      </button>
    </form>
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
    setMsg({ text: 'Password updated. Taking you to your dashboard…', ok: true });
    setTimeout(() => navigate('/dashboard', { replace: true }), 1200);
  };

  if (link.phase !== 'ready') {
    return (
      <AuthLayout>
        <div className="auth-card">
          <h2>{link.phase === 'checking' ? 'Checking your reset link…' : 'Reset link problem'}</h2>
          {link.phase === 'invalid' ? <Notice msg={{ text: link.reason, ok: false }} /> : <p className="lead">One moment.</p>}
          {link.phase === 'invalid' ? (
            <button type="button" className="btn btn-primary btn-block" onClick={() => navigate('/login', { replace: true })}>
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
        <p className="lead">Choose a new password. It works on this website and in the mobile app.</p>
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

/** Seconds to wait before another code can be sent. */
const RESEND_WAIT = 60;

/**
 * "Forgot password?" in three verified steps:
 *   1. Email — a 6-digit code is sent to it (the email also has a link, for when that is easier).
 *   2. Verify code — only a correct, unexpired code opens the next step.
 *   3. New password — typed twice.
 * The page never says whether an email has an account, so it can't be used to look accounts up.
 */
function ForgotPassword({
  initialEmail,
  sendCode,
  onCancel,
  onDone,
}: {
  initialEmail: string;
  sendCode: (email: string) => Promise<string | null>;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [step, setStep] = useState<'email' | 'code' | 'password'>('email');
  const [email, setEmail] = useState(initialEmail.trim());
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const send = async () => {
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return setMsg({ text: 'Enter the email address of your account.', ok: false });
    setBusy(true);
    setMsg(null);
    const err = await sendCode(address);
    setBusy(false);
    if (err) {
      return setMsg({ text: /rate limit|security purposes|too many/i.test(err) ? 'Too many codes were requested. Wait a minute, then try again.' : err, ok: false });
    }
    setEmail(address);
    setCode('');
    setStep('code');
    setWait(RESEND_WAIT);
    setMsg({ text: `If ${address} has an account, we sent a 6-digit code to it. Check your inbox (and Spam).`, ok: true });
  };

  const verify = async () => {
    const token = code.replace(/\s+/g, '');
    if (!/^\d{6,10}$/.test(token)) return setMsg({ text: 'Enter the 6-digit code from the email.', ok: false });
    setBusy(true);
    setMsg(null);
    const verified = await supabase.auth.verifyOtp({ email, token, type: 'recovery' });
    setBusy(false);
    if (verified.error) {
      return setMsg({ text: /expired|invalid/i.test(verified.error.message) ? 'That code is wrong or has expired. Check the newest email, or send a new code.' : verified.error.message, ok: false });
    }
    setStep('password');
    setMsg({ text: 'Code verified. Now choose your new password.', ok: true });
  };

  const save = async () => {
    if (!passwordOk(pw)) return setMsg({ text: PASSWORD_RULE, ok: false });
    if (pw !== pw2) return setMsg({ text: 'The two passwords don’t match.', ok: false });
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setMsg({ text: /different from the old/i.test(error.message) ? 'Choose a password different from your old one.' : error.message, ok: false });
    onDone();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void (step === 'email' ? send() : step === 'code' ? verify() : save());
  };

  // Leaving after a correct code but before saving: don't stay signed in without a new password.
  const cancel = async () => {
    if (step === 'password') await supabase.auth.signOut({ scope: 'local' });
    onCancel();
  };

  const steps = [
    { key: 'email', label: 'Email' },
    { key: 'code', label: 'Verify code' },
    { key: 'password', label: 'New password' },
  ] as const;
  const at = steps.findIndex((s) => s.key === step);

  return (
    <form className="auth-card" onSubmit={submit}>
      <button type="button" className="link" onClick={() => void cancel()} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }}>
        <Icon name="arrowLeft" size={16} /> Back to sign in
      </button>
      <ol className="reset-steps" aria-label={`Step ${at + 1} of 3`}>
        {steps.map((s, i) => (
          <li key={s.key} className={i === at ? 'on' : i < at ? 'done' : ''}>
            <span>{i < at ? <Icon name="check" size={13} /> : i + 1}</span> {s.label}
          </li>
        ))}
      </ol>
      <h2>{step === 'email' ? 'Forgot your password?' : step === 'code' ? 'Enter the code' : 'Choose a new password'}</h2>
      <p className="lead">
        {step === 'email'
          ? 'Enter the email of your account. We’ll send a 6-digit code to check that it’s yours.'
          : step === 'code'
            ? `Type the 6-digit code we sent to ${email}.`
            : 'Your code is correct. Type your new password twice.'}
      </p>
      {step === 'email' ? (
        <Field label="Email" required>
          <IconInput icon="mail" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@cvsu.edu.ph" autoFocus />
        </Field>
      ) : step === 'code' ? (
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
        {step === 'email' ? (busy ? 'Sending…' : 'Send code') : step === 'code' ? (busy ? 'Checking…' : 'Verify code') : busy ? 'Saving…' : 'Save new password'}
      </button>
      {step === 'code' ? (
        <p style={{ textAlign: 'center', color: 'var(--text-soft)' }}>
          No code?{' '}
          <button type="button" className="link" disabled={busy || wait > 0} onClick={() => void send()}>
            {wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
          </button>
          {' · '}
          <button
            type="button"
            className="link"
            onClick={() => {
              setMsg(null);
              setStep('email');
            }}>
            Change email
          </button>
        </p>
      ) : null}
    </form>
  );
}
