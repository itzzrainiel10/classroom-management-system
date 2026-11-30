// Resetting a password with an emailed code, in three steps:
//   1. send   — a 6-digit code is emailed to the account
//   2. code   — the code is checked first; only a correct code moves on
//   3. password — the new password is chosen (typed twice) and saved
// Used by "Forgot password?" (signed out) and Settings → Reset password (signed in).
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { useRef, useState } from 'react';

import { friendlyError, isNetworkError, NETWORK_HELP } from './network-error';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
export const CODE_LEN = 6;

/**
 * Separate, memory-only client: a correct code signs THIS client in (not the app), so a signed-out
 * person isn't half logged in and a signed-in one keeps their own session. It signs out when done.
 */
const resetClient = (): SupabaseClient | null =>
  url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) : null;

export type ResetStep = 'send' | 'code' | 'password' | 'done';
export type ResetMessage = { text: string; ok: boolean } | null;

/** Same rule everywhere: at least 8 characters with letters and numbers. */
export const passwordProblem = (pw: string) =>
  pw.length < 8 || !/[a-z]/i.test(pw) || !/[0-9]/.test(pw) ? 'Use at least 8 characters with letters and numbers.' : null;

export function usePasswordReset() {
  const client = useRef(resetClient()).current;
  const [step, setStep] = useState<ResetStep>('send');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<ResetMessage>(null);
  const sentTo = useRef('');

  /** Step 1: email a code (also "Send a new code"). */
  const sendCode = async (email: string) => {
    const address = email.trim().toLowerCase();
    if (!client) return setMessage({ text: 'The app is not connected to the server.', ok: false });
    if (!address.includes('@')) return setMessage({ text: 'Enter your email address.', ok: false });
    setBusy(true);
    setMessage(null);
    const { error } = await client.auth.resetPasswordForEmail(address);
    setBusy(false);
    if (error) return setMessage({ text: friendlyError(error.message), ok: false });
    sentTo.current = address;
    setStep('code');
    setMessage({ text: `We sent a ${CODE_LEN}-digit code to ${address}. Check your inbox and spam folder.`, ok: true });
  };

  /** Step 2: check the code. Only a correct code opens the new-password step. */
  const verifyCode = async (code: string) => {
    if (!client) return;
    if (code.trim().length !== CODE_LEN) return setMessage({ text: `Enter the ${CODE_LEN}-digit code from the email.`, ok: false });
    setBusy(true);
    setMessage(null);
    const { error } = await client.auth.verifyOtp({ email: sentTo.current, token: code.trim(), type: 'recovery' });
    setBusy(false);
    if (error) return setMessage({ text: isNetworkError(error.message) ? NETWORK_HELP : 'That code is wrong or has expired. Check the newest email or send a new code.', ok: false });
    setStep('password');
    setMessage({ text: 'Code verified. Now choose your new password.', ok: true });
  };

  /** Step 3: save the new password (typed twice). */
  const savePassword = async (password: string, confirm: string) => {
    if (!client) return;
    const problem = passwordProblem(password);
    if (problem) return setMessage({ text: problem, ok: false });
    if (password !== confirm) return setMessage({ text: 'The two passwords do not match.', ok: false });
    setBusy(true);
    setMessage(null);
    const { error } = await client.auth.updateUser({ password });
    if (error) {
      setBusy(false);
      if (/session|jwt|expired/i.test(error.message)) {
        setStep('code');
        return setMessage({ text: 'The code has expired. Send a new code and try again.', ok: false });
      }
      return setMessage({ text: /different from the old/i.test(error.message) ? 'Choose a password different from your old one.' : friendlyError(error.message), ok: false });
    }
    await client.auth.signOut({ scope: 'local' });
    setBusy(false);
    setMessage(null);
    setStep('done');
  };

  return { step, busy, message, sendCode, verifyCode, savePassword };
}
