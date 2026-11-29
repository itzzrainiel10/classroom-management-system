-- Notifications remember what they are about, so tapping one can open it
-- (e.g. a class message opens that announcement's discussion).
ALTER TABLE public.notifications
  ADD COLUMN class_id uuid,
  ADD COLUMN ref_id uuid;

CREATE OR REPLACE FUNCTION public.notify(_user uuid, _kind text, _title text, _body text, _class_id uuid, _ref_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF _user IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, kind, title, body, class_id, ref_id)
      VALUES (_user, _kind, _title, COALESCE(_body, ''), _class_id, _ref_id);
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL; -- a notification problem never blocks the change itself
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.notify(uuid, text, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify(uuid, text, text, text, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.notify_announcement_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _class_id uuid;
  _section_id uuid;
  _instructor_id uuid;
  _announcement_title text;
  _class_code text;
  _section text;
  _where text;
  _recipient uuid;
  _is_mentioned boolean;
  _mentioned_ids uuid[];
BEGIN
  _mentioned_ids := COALESCE(NEW.mentioned_user_ids, ARRAY[]::uuid[]);
  SELECT a.class_id, c.section_id, c.instructor_id, a.title, c.code, c.section
    INTO _class_id, _section_id, _instructor_id, _announcement_title, _class_code, _section
    FROM public.announcements a
    JOIN public.classes c ON c.id = a.class_id
    WHERE a.id = NEW.announcement_id
      AND c.archived_at IS NULL;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  _where := _class_code || CASE WHEN nullif(btrim(_section), '') IS NULL THEN '' ELSE ' · ' || btrim(_section) END;

  FOR _recipient IN
    SELECT DISTINCT p.id
      FROM public.class_students cs
      JOIN public.profiles p ON lower(trim(p.email)) = lower(trim(cs.email))
      WHERE cs.class_id = _class_id
        AND p.id <> NEW.author_id
        AND p.id IS DISTINCT FROM _instructor_id
        AND p.status = 'active'
        AND (_section_id IS NULL OR p.section_id = _section_id)
  LOOP
    _is_mentioned := _recipient = ANY(_mentioned_ids);
    PERFORM public.notify(
      _recipient,
      CASE WHEN _is_mentioned THEN 'announcement_mention' ELSE 'announcement_message' END,
      CASE WHEN _is_mentioned THEN 'You were mentioned in a class message' ELSE 'New message on a class announcement' END,
      CASE
        WHEN _is_mentioned THEN format('%s mentioned you in "%s" · %s', NEW.author_name, _announcement_title, _where)
        ELSE format('%s replied to "%s" in %s', NEW.author_name, _announcement_title, _where)
      END,
      _class_id,
      NEW.announcement_id
    );
  END LOOP;

  IF _instructor_id IS NOT NULL AND _instructor_id <> NEW.author_id THEN
    _is_mentioned := _instructor_id = ANY(_mentioned_ids);
    PERFORM public.notify(
      _instructor_id,
      CASE WHEN _is_mentioned THEN 'announcement_mention' ELSE 'announcement_message' END,
      CASE WHEN _is_mentioned THEN 'You were mentioned in a class message' ELSE 'New message on your announcement' END,
      CASE
        WHEN _is_mentioned THEN format('%s mentioned you in "%s" · %s', NEW.author_name, _announcement_title, _where)
        ELSE format('%s replied to "%s" in %s', NEW.author_name, _announcement_title, _where)
      END,
      _class_id,
      NEW.announcement_id
    );
  END IF;

  RETURN NEW;
END
$function$;
