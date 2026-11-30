-- "Online" / "Active 5 min ago" in Messages. While the app (or the instructor website) is open it
-- calls touch_presence() about every 45 seconds; someone is online when that was in the last
-- ~90 seconds, otherwise the chat shows when they were last active.
--
-- Kept in its own small table (not profiles) so these frequent updates don't trigger the profile
-- triggers or the live updates other screens listen to. Only people you share a conversation
-- with can see your last-active time.

CREATE TABLE IF NOT EXISTS public.user_presence (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_presence ENABLE ROW LEVEL SECURITY;
-- No direct access: read and write only through the functions below.
REVOKE ALL ON public.user_presence FROM anon, authenticated;
GRANT ALL ON public.user_presence TO service_role;

/** "I'm here": marks the signed-in person as active right now. */
CREATE OR REPLACE FUNCTION public.touch_presence()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.user_presence (user_id, last_seen_at)
  SELECT auth.uid(), now() WHERE auth.uid() IS NOT NULL
  ON CONFLICT (user_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;
$function$;

/** When each person I share a conversation with was last active (null = never seen). */
CREATE OR REPLACE FUNCTION public.my_contacts_presence()
 RETURNS TABLE(user_id uuid, last_seen_at timestamptz)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT DISTINCT other.user_id, p.last_seen_at
  FROM public.conversation_participants me
  JOIN public.conversation_participants other ON other.conversation_id = me.conversation_id AND other.user_id <> me.user_id
  LEFT JOIN public.user_presence p ON p.user_id = other.user_id
  WHERE me.user_id = auth.uid();
$function$;

REVOKE EXECUTE ON FUNCTION public.touch_presence() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.my_contacts_presence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_presence() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_contacts_presence() TO authenticated, service_role;
