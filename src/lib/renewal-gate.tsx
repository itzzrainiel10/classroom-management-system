import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { useAuth } from './auth';
import { fetchMyRenewal, type RenewalState } from './renewal';

/**
 * Google sign-in → renewal only. A student or instructor who signed in with Google sees nothing but
 * the renewal screen (form, or "waiting for approval") until an administrator approves their renewal
 * for the semester. Email-and-password sign-ins are not gated. The database still decides what anyone
 * can read; this only decides which screens the app opens.
 */
type GateValue = {
  /** True while only the renewal screen may open (also while the status is still being checked). */
  gated: boolean;
  data: RenewalState | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
};

const GateContext = createContext<GateValue>({ gated: false, data: null, loading: false, error: null, refresh: async () => {} });

export function RenewalGateProvider({ children }: { children: ReactNode }) {
  const { status, role, loginProvider, userId } = useAuth();
  const applies = status === 'signed-in' && !!role && loginProvider === 'google';
  const [data, setData] = useState<RenewalState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!applies) return;
    setLoading(true);
    try {
      setData(await fetchMyRenewal());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [applies]);

  // Check on sign-in (and for each new account), and again whenever the app comes back to the front,
  // so an approval made meanwhile opens the app.
  useEffect(() => {
    setData(null);
    setError(null);
    if (!applies) return;
    void refresh();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void refresh());
    return () => sub.remove();
  }, [applies, userId, refresh]);

  // Not known yet (loading, or the check failed with nothing saved) counts as gated: nothing else opens.
  const gated = applies && (data === null || (data.open && data.renewal?.status !== 'approved'));

  return <GateContext.Provider value={{ gated, data, loading, error, refresh }}>{children}</GateContext.Provider>;
}

export function useRenewalGate() {
  return useContext(GateContext);
}
