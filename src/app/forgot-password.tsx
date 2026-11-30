import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { StepDots } from '@/components/step-dots';
import { Button, Caption, Card, Field, PasswordField } from '@/components/ui';
import { colors, radius, shadow, text, themed } from '@/constants/theme';
import { CODE_LEN, usePasswordReset } from '@/lib/password-reset';

const STEPS = ['Email', 'Verify code', 'New password'] as const;

/** Forgot password: email → verify the code → new password (shown only after a correct code). */
export default function ForgotPassword() {
  const params = useLocalSearchParams<{ email?: string }>();
  const { step, busy, message, sendCode, verifyCode, savePassword } = usePasswordReset();
  const [email, setEmail] = useState(params.email ?? '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const at = step === 'send' ? 0 : step === 'code' ? 1 : 2;

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Pressable onPress={() => router.back()} hitSlop={10} style={({ pressed }) => [styles.back, pressed && { opacity: 0.7 }]} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={20} color={colors.text} />
          </Pressable>

          <View style={{ gap: 10, alignItems: 'center' }}>
            <View style={styles.iconCircle}>
              <Ionicons
                name={step === 'done' ? 'checkmark' : step === 'password' ? 'lock-closed-outline' : step === 'code' ? 'shield-checkmark-outline' : 'key-outline'}
                size={30}
                color={colors.primary}
              />
            </View>
            <Text style={[text.display, { textAlign: 'center' }]}>
              {step === 'send' ? 'Forgot password?' : step === 'code' ? 'Enter the code' : step === 'password' ? 'New password' : 'Password changed'}
            </Text>
            <Caption style={{ textAlign: 'center', maxWidth: 300 }}>
              {step === 'send'
                ? 'Enter your account email and we’ll send you a code to reset your password.'
                : step === 'code'
                  ? `Type the ${CODE_LEN}-digit code we emailed you.`
                  : step === 'password'
                    ? 'Your code is correct. Choose a new password.'
                    : 'You can now log in with your new password.'}
            </Caption>
          </View>

          {step !== 'done' ? <StepDots steps={STEPS} at={at} /> : null}

          <Card style={{ gap: 16, padding: 20 }}>
            {step === 'send' ? (
              <Field label="Email address" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder="Enter your CvSU email" />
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
                <Ionicons name={message.ok ? (step === 'password' ? 'checkmark-circle' : 'mail-outline') : 'alert-circle'} size={18} color={message.ok ? colors.primary : colors.danger} />
                <Text style={[styles.noticeText, { color: message.ok ? colors.primary : colors.danger }]}>{message.text}</Text>
              </View>
            ) : null}

            {step === 'send' ? <Button title="Send code" iconRight="arrow-forward" onPress={() => sendCode(email)} loading={busy} /> : null}
            {step === 'code' ? (
              <>
                <Button title="Verify code" iconRight="arrow-forward" onPress={() => verifyCode(code)} loading={busy} disabled={code.length !== CODE_LEN} />
                <Pressable onPress={() => sendCode(email)} disabled={busy} style={{ alignSelf: 'center', padding: 4 }}>
                  <Caption>
                    Didn’t get it? <Text style={{ color: colors.primary, fontWeight: '800' }}>Send a new code</Text>
                  </Caption>
                </Pressable>
              </>
            ) : null}
            {step === 'password' ? <Button title="Change password" icon="checkmark" onPress={() => savePassword(password, confirm)} loading={busy} /> : null}
            {step === 'done' ? <Button title="Back to Log In" icon="log-in-outline" onPress={() => router.back()} /> : null}
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.background },
    // Forms stay phone-width on tablets and the web.
    content: { padding: 22, gap: 22, flexGrow: 1, width: '100%', maxWidth: 524, alignSelf: 'center' },
    back: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.card,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
      ...shadow.sm,
    },
    iconCircle: { width: 68, height: 68, borderRadius: 34, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
    notice: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', padding: 12, borderRadius: radius.md },
    noticeOk: { backgroundColor: colors.primarySoft },
    noticeErr: { backgroundColor: colors.dangerSoft },
    noticeText: { flex: 1, fontSize: 13.5, lineHeight: 19, fontWeight: '600' },
  }),
);
