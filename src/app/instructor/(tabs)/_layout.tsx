import { Tabs } from 'expo-router';

import { tabIcon, screenLayout, useMessagesBadge, useTabOptions } from '@/components/nav';
import { useThemeVersion } from '@/constants/theme';

export default function InstructorTabs() {
  useThemeVersion(); // re-apply tab bar colors after a theme change
  const tabOptions = useTabOptions();
  const unread = useMessagesBadge();
  return (
    <Tabs screenOptions={tabOptions} screenLayout={screenLayout}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: tabIcon('home') }} />
      <Tabs.Screen name="classes" options={{ title: 'Classes', tabBarIcon: tabIcon('people') }} />
      <Tabs.Screen name="results" options={{ title: 'Results', tabBarIcon: tabIcon('bar-chart') }} />
      <Tabs.Screen name="messages" options={{ title: 'Messages', tabBarIcon: tabIcon('chatbubbles'), tabBarBadge: unread }} />
      <Tabs.Screen name="schedule" options={{ title: 'Schedule', tabBarIcon: tabIcon('calendar') }} />
    </Tabs>
  );
}
