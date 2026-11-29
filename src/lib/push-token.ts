// This phone's Expo push token (registered in device_tokens so the server can send message pushes).
import { supabase } from './supabase';

let current: string | null = null;
/** The conversation open on screen right now (its pushes are not shown as banners). */
let openConversation: string | null = null;

export const setPushToken = (t: string | null) => {
  current = t;
};
export const setOpenConversation = (id: string | null) => {
  openConversation = id;
};
export const getOpenConversation = () => openConversation;

/** Before signing out: this phone stops getting the account's pushes. */
export async function unregisterPush() {
  if (!current || !supabase) return;
  try {
    await supabase.rpc('unregister_device_token', { _token: current });
  } catch {
    /* offline: the token is replaced at the next sign-in on this phone */
  }
}
