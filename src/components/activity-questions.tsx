import { useState } from 'react';

import { AnnouncementChat } from '@/components/announcement-chat';
import { Button } from '@/components/ui';

/** "Chats" button under an activity: opens the class chat about it, for questions (live, like Messages). */
export function ActivityQuestions({ activityId, initiallyOpen = false }: { activityId: string; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <>
      <Button
        title={open ? 'Hide chats' : 'Chats'}
        icon={open ? 'chevron-up' : 'chatbubbles-outline'}
        variant="secondary"
        small
        onPress={() => setOpen((v) => !v)}
      />
      {open ? <AnnouncementChat kind="activity" announcementId={activityId} /> : null}
    </>
  );
}
