import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { useAuth } from '@/lib/auth';
import { getOpenConversation, setPushToken } from '@/lib/push-token';
import { supabase } from '@/lib/supabase';

// A push for the conversation already on screen is not shown as a banner (the chat updates live).
Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const conv = (n.request.content.data as { conversationId?: string } | undefined)?.conversationId;
    const here = !!conv && conv === getOpenConversation();
    return { shouldShowBanner: !here, shouldShowList: !here, shouldPlaySound: !here, shouldSetBadge: false };
  },
});

/** Opens the screen a notification points to (e.g. "/messages/<id>"). */
function openFrom(response: Notifications.NotificationResponse | null) {
  const url = (response?.notification.request.content.data as { url?: string } | undefined)?.url;
  if (typeof url === 'string' && url.startsWith('/messages/')) router.push(url as `/messages/${string}`);
}

/**
 * While signed in (student or instructor): asks permission, registers this phone for message pushes,
 * and opens the conversation when a notification is tapped. Push needs a development or store build;
 * in Expo Go it is skipped quietly and in-app notifications still work.
 */
export function PushSetup() {
  const { status, role, userId } = useAuth();

  useEffect(() => {
    if (status !== 'signed-in' || !role || !userId || !supabase || Platform.OS === 'web') return;
    let cancelled = false;
    (async () => {
      try {
        if (Platform.OS === 'android') {
          await Notifications.setNotificationChannelAsync('default', { name: 'Messages', importance: Notifications.AndroidImportance.HIGH });
        }
        let perm = await Notifications.getPermissionsAsync();
        if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
        if (!perm.granted || cancelled) return;
        const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
        const token = (await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data;
        if (cancelled) return;
        setPushToken(token);
        await supabase!.rpc('register_device_token', { _token: token, _platform: Platform.OS });
      } catch {
        // Expo Go (no remote push), a simulator, or offline: in-app notifications still work.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, role, userId]);

  useEffect(() => {
    if (status !== 'signed-in' || !role || Platform.OS === 'web') return;
    // Opened by tapping a notification while the app was closed…
    void Notifications.getLastNotificationResponseAsync().then(openFrom).catch(() => {});
    // …or while it was running.
    const sub = Notifications.addNotificationResponseReceivedListener(openFrom);
    return () => sub.remove();
  }, [status, role]);

  return null;
}
