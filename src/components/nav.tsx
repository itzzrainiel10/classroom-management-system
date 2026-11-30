import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, Tabs } from 'expo-router';
import { Fragment, type ComponentProps, type ReactElement } from 'react';
import type { ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, getA11y, shadow, useThemeVersion } from '@/constants/theme';
import { useRemote } from '@/hooks/use-remote';
import { fetchUnreadCount } from '@/lib/messages';

/** Header look for stack screens. A function, so it always uses the current theme and text size. */
export const headerOptions = () =>
  ({
    headerStyle: { backgroundColor: colors.background },
    headerTintColor: colors.primary,
    headerTitleStyle: { fontWeight: '700', fontSize: 17 * getA11y().scale, color: colors.text },
    headerShadowVisible: false,
    // The title follows the app's own text size only (Settings → Accessibility), not the phone's.
    headerTitleAllowFontScaling: false,
    headerBackButtonDisplayMode: 'minimal',
    contentStyle: { backgroundColor: colors.background },
  }) as const;

export const stackOptions: ComponentProps<typeof Stack>['screenOptions'] = () => headerOptions();

/**
 * Bottom tab bar options. The app is drawn edge-to-edge, so the bar's height and bottom padding
 * include the phone's own bottom bar (home indicator / ◁ ○ □ buttons); otherwise the icons and
 * labels sit too low, half under it. Taller with bigger text so the labels aren't cut off.
 */
export function useTabOptions(): ComponentProps<typeof Tabs>['screenOptions'] {
  const { bottom } = useSafeAreaInsets();
  return () => {
    const scale = getA11y().scale;
    // Lifted a little above the phone's own bottom bar (6 more than its inset, at least 14 in all).
    const pad = Math.max(bottom, 8) + 6;
    return {
      headerShown: false,
      tabBarActiveTintColor: colors.primary,
      tabBarInactiveTintColor: colors.muted,
      tabBarStyle: { backgroundColor: colors.card, borderTopWidth: 0, paddingTop: 6, paddingBottom: pad, height: Math.round(52 + 14 * (scale - 1)) + 6 + pad, ...shadow.md },
      tabBarLabelStyle: { fontWeight: '700', fontSize: 11 * scale, letterSpacing: 0.2 },
      // Labels follow the app's text size; the phone's font setting would cut them off on 5 tabs.
      tabBarAllowFontScaling: false,
      sceneStyle: { backgroundColor: colors.background },
    };
  };
}

/** Re-draws a screen when the theme or text size changes (navigation history is kept). */
function ThemedScreen({ children }: { children: ReactElement }) {
  const v = useThemeVersion();
  return <Fragment key={v}>{children}</Fragment>;
}

// Routes that hold another navigator: their own screens re-draw themselves.
const NESTED = new Set(['student', 'instructor', '(tabs)']);

/** Pass as `screenLayout` on every navigator. */
export const screenLayout = ({ route, children }: { route: { name: string }; children: ReactElement }) =>
  NESTED.has(route.name) ? children : <ThemedScreen>{children}</ThemedScreen>;

/** Unread private messages for the Messages tab's badge (undefined = no badge). */
export function useMessagesBadge(): string | undefined {
  const { data } = useRemote('unread-messages', fetchUnreadCount);
  return data ? (data > 99 ? '99+' : String(data)) : undefined;
}

type IconName = ComponentProps<typeof Ionicons>['name'];
export const tabIcon =
  (name: IconName) =>
  ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} color={String(color ?? '')} size={size} />;
