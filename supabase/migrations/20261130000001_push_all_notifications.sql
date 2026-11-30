-- Every in-app notification also goes to the person's phones as a push (Expo), so students and
-- instructors who installed the app see announcements, new activities, results, reviews,
-- schedule and enrollment notices even while the app is closed. Private messages already send
-- their own push from send_message(), so they are skipped here (no double banners).
-- A push problem never blocks the notification itself.

CREATE OR REPLACE FUNCTION public.trg_push_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tokens jsonb;
BEGIN
  IF NEW.kind = 'direct_message' OR NEW.read_at IS NOT NULL THEN RETURN NEW; END IF;
  -- Grouped notices ("New messages in …") are updated in place: push again only when bumped.
  IF TG_OP = 'UPDATE' AND NEW.created_at <= OLD.created_at THEN RETURN NEW; END IF;
  BEGIN
    SELECT jsonb_agg(jsonb_build_object(
             'to', t.token,
             'sound', 'default',
             'channelId', 'default',
             'priority', 'high',
             'title', NEW.title,
             'body', left(NEW.body, 180),
             'data', jsonb_build_object(
               'notice', jsonb_build_object('id', NEW.id, 'kind', NEW.kind, 'title', NEW.title, 'class_id', NEW.class_id, 'ref_id', NEW.ref_id))))
      INTO _tokens FROM public.device_tokens t WHERE t.user_id = NEW.user_id;
    IF _tokens IS NOT NULL THEN
      PERFORM net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        body := _tokens,
        headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb);
    END IF;
  EXCEPTION WHEN others THEN
    NULL;
  END;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.trg_push_notification() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS push_notification ON public.notifications;
CREATE TRIGGER push_notification AFTER INSERT OR UPDATE OF created_at ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.trg_push_notification();
