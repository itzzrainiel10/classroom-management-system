import { Stack } from 'expo-router';

import { screenLayout, stackOptions } from '@/components/nav';
import { useThemeVersion } from '@/constants/theme';

/** Private messages — the same screens for students and instructors. */
export default function MessagesLayout() {
  useThemeVersion();
  return (
    <Stack screenOptions={stackOptions} screenLayout={screenLayout}>
      <Stack.Screen name="index" options={{ title: 'Messages' }} />
      <Stack.Screen name="new" options={{ title: 'New message' }} />
      <Stack.Screen name="[id]" options={{ title: '' }} />
    </Stack>
  );
}
