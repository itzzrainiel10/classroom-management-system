import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { AnimatedSplash } from '@/components/animated-splash';
import { PushSetup } from '@/components/push-setup';
import { headerOptions, screenLayout } from '@/components/nav';
import { colors, isDark, useThemeVersion } from '@/constants/theme';
import { AuthProvider, useAuth } from '@/lib/auth';
import { LiveUpdates } from '@/lib/live';
import { OutboxProvider } from '@/lib/outbox';
import { PresenceHeartbeat } from '@/lib/presence';
import { RenewalGateProvider, useRenewalGate } from '@/lib/renewal-gate';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Tracks the keyboard frame by frame on every phone, so typing boxes stay right above it. */}
      <KeyboardProvider>
      <AuthProvider>
        <OutboxProvider>
          <RenewalGateProvider>
            <LiveUpdates />
            <Root />
          </RenewalGateProvider>
        </OutboxProvider>
      </AuthProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

function Root() {
  const { status } = useAuth();
  useThemeVersion(); // re-draw with the new colors after a theme change
  const ready = status !== 'loading';
  return (
    <View style={{ flex: 1, backgroundColor: colors.primary }}>
      <StatusBar style={ready && !isDark() ? 'dark' : 'light'} />
      {ready ? <RootStack /> : null}
      <AnimatedSplash ready={ready} />
    </View>
  );
}

function RootStack() {
  const { status, role, application } = useAuth();
  const signedIn = status === 'signed-in';
  const push = <PushSetup />;
  // Pending / rejected instructor applicants only get the application status screen.
  const applicant = signedIn && !role && !!application;
  // Google sign-in: only the renewal screen until the semester renewal is approved.
  const { gated } = useRenewalGate();
  const open = signedIn && !gated;

  return (
    <>
    {push}
    <PresenceHeartbeat />
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} screenLayout={screenLayout}>
      <Stack.Screen name="index" />
      <Stack.Screen name="auth-callback" />
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="welcome" />
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="forgot-password" />
      </Stack.Protected>
      <Stack.Protected guard={applicant}>
        <Stack.Screen name="application" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && gated}>
        <Stack.Screen name="renewal" />
      </Stack.Protected>
      <Stack.Protected guard={open}>
        <Stack.Screen name="settings" options={() => ({ ...headerOptions(), headerShown: true, title: 'Settings' })} />
        <Stack.Screen name="change-password" options={() => ({ ...headerOptions(), headerShown: true, title: 'Reset password' })} />
      </Stack.Protected>
      <Stack.Protected guard={open && !!role}>
        <Stack.Screen name="messages" />
      </Stack.Protected>
      <Stack.Protected guard={open && role === 'instructor'}>
        <Stack.Screen name="instructor" />
      </Stack.Protected>
      <Stack.Protected guard={open && role === 'student'}>
        <Stack.Screen name="student" />
      </Stack.Protected>
    </Stack>
    </>
  );
}
