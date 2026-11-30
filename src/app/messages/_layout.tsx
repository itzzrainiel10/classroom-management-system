import { Stack } from 'expo-router';

import { HeaderBack, screenLayout, stackOptions } from '@/components/nav';
import { useThemeVersion } from '@/constants/theme';

/**
 * Private messages — the same screens for students and instructors. The list is the Messages tab,
 * so a chat or New message is the FIRST screen of this stack and its header has no back arrow of
 * its own: those two get one (HeaderBack) that returns to the tab.
 */
export default function MessagesLayout() {
  useThemeVersion();
  return (
    <Stack screenOptions={stackOptions} screenLayout={screenLayout}>
      <Stack.Screen name="index" options={{ title: 'Messages' }} />
      <Stack.Screen name="new" options={{ title: 'New message', headerLeft: ({ tintColor }) => <HeaderBack tint={tintColor} /> }} />
      <Stack.Screen name="[id]" options={{ title: '', headerLeft: ({ tintColor }) => <HeaderBack tint={tintColor} /> }} />
    </Stack>
  );
}
