import { Redirect } from 'expo-router';

import { useAuth } from '@/lib/auth';
import { useRenewalGate } from '@/lib/renewal-gate';

export default function Index() {
  const { status, role, application } = useAuth();
  const { gated } = useRenewalGate();
  if (status !== 'signed-in') return <Redirect href="/welcome" />;
  if (!role && application) return <Redirect href="/application" />;
  // Google sign-in: only the renewal screen until the semester renewal is approved.
  if (gated) return <Redirect href="/renewal" />;
  return <Redirect href={role === 'instructor' ? '/instructor' : '/student'} />;
}
