-- "Who reacted": names of the people who reacted in a class chat (under an announcement, or the
-- questions on an activity). Profiles are private, so this returns only the reactors' names, and only
-- to members of that class chat.

CREATE OR REPLACE FUNCTION public.thread_reactor_names(_kind text, _thread uuid)
 RETURNS TABLE(user_id uuid, full_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF _kind = 'announcement' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.announcements a
       WHERE a.id = _thread AND public.can_access_class_announcement(a.class_id)
    ) THEN
      RETURN;
    END IF;
    RETURN QUERY
      SELECT DISTINCT p.id, COALESCE(NULLIF(btrim(p.full_name), ''), 'Class member')
        FROM public.announcement_message_reactions r
        JOIN public.profiles p ON p.id = r.user_id
       WHERE r.announcement_id = _thread;
  ELSIF _kind = 'activity' THEN
    IF NOT public.is_assignment_member(_thread) THEN
      RETURN;
    END IF;
    RETURN QUERY
      SELECT DISTINCT p.id, COALESCE(NULLIF(btrim(p.full_name), ''), 'Class member')
        FROM public.assignment_message_reactions r
        JOIN public.profiles p ON p.id = r.user_id
       WHERE r.assignment_id = _thread;
  END IF;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.thread_reactor_names(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thread_reactor_names(text, uuid) TO authenticated, service_role;
