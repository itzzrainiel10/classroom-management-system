import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Caption, Card, H2, Loading, Screen } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { useAuth } from '@/lib/auth';
import { fmtDate } from '@/lib/format';
import { useRenewalGate } from '@/lib/renewal-gate';

import InstructorRenew from './instructor/renew';
import StudentRenew from './student/renew';

/**
 * The only screen a Google sign-in opens until the semester renewal is approved (see renewal-gate):
 * the renewal form, or the request's status while it waits for the administrator. Sign out is the
 * only other action.
 */
export default function RenewalOnly() {
  const { role, signOut } = useAuth();
  const { data, loading, error, refresh } = useRenewalGate();
  const [editing, setEditing] = useState(false);
  const isStudent = role !== 'instructor';
  const r = data?.renewal ?? null;
  const showForm = !!data && (!r || r.status === 'rejected' || editing);

  const header = (
    <View style={styles.top}>
      <View style={{ flex: 1 }}>
        <Text style={styles.title}>{isStudent ? 'Renew your enrollment' : 'Confirm your teaching status'}</Text>
        <Caption>{data?.label ? `For ${data.label}` : 'Semester renewal'}</Caption>
      </View>
      <Pressable onPress={() => void signOut()} hitSlop={8} style={({ pressed }) => [styles.signOut, pressed && { opacity: 0.7 }]} accessibilityLabel="Sign out">
        <Ionicons name="log-out-outline" size={18} color={colors.primary} />
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </View>
  );

  if (!data) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        {header}
        {loading || !error ? (
          <Loading />
        ) : (
          <Screen>
            <Card style={{ gap: 10 }}>
              <H2>Can’t check your renewal</H2>
              <Caption>Connect to the internet, then try again. The app opens once your renewal is approved.</Caption>
              <Button title="Try again" icon="refresh" onPress={() => void refresh()} loading={loading} />
            </Card>
          </Screen>
        )}
      </SafeAreaView>
    );
  }

  if (showForm) {
    const done = () => {
      setEditing(false);
      void refresh();
    };
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        {header}
        {r?.status === 'rejected' && !editing ? (
          <View style={styles.rejected}>
            <Ionicons name="alert-circle" size={18} color={colors.danger} />
            <Text style={styles.rejectedText}>Not approved{r.reason ? `: ${r.reason}` : ''}. Fix your details and send it again.</Text>
          </View>
        ) : null}
        <View style={{ flex: 1 }}>{isStudent ? <StudentRenew onSubmitted={done} /> : <InstructorRenew onSubmitted={done} />}</View>
      </SafeAreaView>
    );
  }

  // Sent, waiting for the administrator.
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {header}
      <Screen onRefresh={() => void refresh()} refreshing={loading}>
        <Card tone="gold" style={{ gap: 10 }}>
          <View style={styles.head}>
            <Ionicons name="time-outline" size={22} color={colors.goldInk} />
            <H2 style={{ flex: 1 }}>Waiting for approval</H2>
          </View>
          <Caption style={{ color: colors.text }}>
            Your {isStudent ? 'enrollment' : 'teaching status'} for {data.label} was sent
            {r?.submitted_at ? ` on ${fmtDate(r.submitted_at)}` : ''}.
            {isStudent && r?.preferred_section_name ? ` Requested section: ${r.preferred_section_name}.` : ''} The app opens once an
            administrator approves it.
          </Caption>
          <Button title="Check again" icon="refresh" onPress={() => void refresh()} loading={loading} />
          <Button title="Edit and send again" variant="secondary" small onPress={() => setEditing(true)} />
        </Card>
      </Screen>
    </SafeAreaView>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.background },
    top: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    title: { fontSize: 18, fontWeight: '800', color: colors.text },
    signOut: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.primarySoft },
    signOutText: { color: colors.primary, fontWeight: '700', fontSize: 13 },
    head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    rejected: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', margin: 16, marginBottom: 0, padding: 12, borderRadius: radius.md, backgroundColor: colors.dangerSoft },
    rejectedText: { flex: 1, color: colors.danger, fontSize: 13.5, lineHeight: 19, fontWeight: '600' },
  }),
);
