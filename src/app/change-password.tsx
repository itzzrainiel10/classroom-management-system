import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { StepDots } from '@/components/step-dots';
import { Button, Caption, Card, Field, H2, PasswordField, Screen } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { useAuth } from '@/lib/auth';
import { CODE_LEN, usePasswordReset } from '@/lib/password-reset';

const STEPS = ['Send code', 'Verify code', 'New password'] as const;

/**
 * Settings → Reset password: a code is emailed to the account, the code is verified, and only then
 * the new password is chosen. You stay logged in the whole time.
 */
export default function ChangePassword() {
  const { email } = useAuth();
  const { step, busy, message, sendCode, verifyCode, savePassword } = usePasswordReset();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const address = (email ?? '').trim().toLowerCase();
  const at = step === 'send' ? 0 : step === 'code' ? 1 : 2;

  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: 8 }}>
        <View style={styles.iconCircle}>
          <Ionicons
            name={step === 'done' ? 'checkmark' : step === 'password' ? 'lock-closed-outline' : step === 'code' ? 'shield-checkmark-outline' : 'key-outline'}
            size={28}
            color={colors.primary}
          />
        </View>
        <H2 style={{ textAlign: 'center' }}>
          {step === 'done' ? 'Password changed' : step === 'code' ? 'Enter the code' : step === 'password' ? 'New password' : 'Reset your password'}
        </H2>
        <Caption style={{ textAlign: 'center', maxWidth: 300 }}>
          {step === 'send'
            ? `We’ll email a ${CODE_LEN}-digit code to your account. You stay logged in while you change it.`
            : step === 'code'
              ? `Type the ${CODE_LEN}-digit code we emailed to ${address}.`
              : step === 'password'
                ? 'Your code is correct. Choose a new password.'
                : 'Use your new password the next time you log in, here or on the website.'}
        </Caption>
      </View>

      {step !== 'done' ? <StepDots steps={STEPS} at={at} /> : null}

      <Card style={{ gap: 16 }}>
        {step === 'send' ? (
          <View style={styles.emailRow}>
            <Ionicons name="mail-outline" size={18} color={colors.primary} />
            <Text style={styles.email} numberOfLines={1}>
              {address || 'No email on this account'}
            </Text>
          </View>
        ) : null}

        {step === 'code' ? (
          <Field
            label={`${CODE_LEN}-digit code`}
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, CODE_LEN))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            placeholder="123456"
            maxLength={CODE_LEN}
            autoFocus
          />
        ) : null}

        {step === 'password' ? (
          <>
            <PasswordField label="New password" value={password} onChangeText={setPassword} placeholder="At least 8 characters, letters and numbers" autoComplete="new-password" autoFocus />
            <PasswordField label="Confirm new password" value={confirm} onChangeText={setConfirm} placeholder="Type it again" autoComplete="new-password" />
          </>
        ) : null}

        {message ? (
          <View style={[styles.notice, message.ok ? styles.noticeOk : styles.noticeErr]}>
            <Ionicons name={message.ok ? (step === 'password' ? 'checkmark-circle-outline' : 'mail-outline') : 'alert-circle-outline'} size={18} color={message.ok ? colors.primary : colors.danger} />
            <Text style={[styles.noticeText, { color: message.ok ? colors.text : colors.danger }]}>{message.text}</Text>
          </View>
        ) : null}

        {step === 'send' ? <Button title="Send code to my email" icon="paper-plane-outline" onPress={() => sendCode(address)} loading={busy} disabled={!address} /> : null}
        {step === 'code' ? (
          <>
            <Button title="Verify code" iconRight="arrow-forward" onPress={() => verifyCode(code)} loading={busy} disabled={code.length !== CODE_LEN} />
            <Button title="Send a new code" variant="ghost" onPress={() => sendCode(address)} disabled={busy} small />
          </>
        ) : null}
        {step === 'password' ? <Button title="Save new password" icon="checkmark" onPress={() => savePassword(password, confirm)} loading={busy} /> : null}
        {step === 'done' ? <Button title="Back to Settings" onPress={() => router.back()} /> : null}
      </Card>
    </Screen>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    iconCircle: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
    emailRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.primarySoft, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12 },
    email: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '700' },
    notice: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: 12, borderRadius: radius.md },
    noticeOk: { backgroundColor: colors.primarySoft },
    noticeErr: { backgroundColor: colors.dangerSoft },
    noticeText: { flex: 1, fontSize: 13.5, lineHeight: 19 },
  }),
);
