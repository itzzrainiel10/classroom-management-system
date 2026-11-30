import { ConversationList } from '@/app/messages';

/** The Messages tab of the bottom bar (opening a conversation goes to /messages/[id]). */
export default function MessagesTab() {
  return <ConversationList inTab />;
}
