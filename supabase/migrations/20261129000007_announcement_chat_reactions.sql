-- Announcement chat works like private messages: Messenger-style reactions (one per person) and
-- deleting a message (its author, or the class instructor for moderation).

ALTER TABLE public.announcement_message_reactions
  ADD COLUMN emoji text NOT NULL DEFAULT '❤️' CHECK (emoji IN ('❤️', '😆', '😮', '😢', '😡', '👍'));

ALTER TABLE public.announcement_messages ADD COLUMN deleted_at timestamptz;
ALTER TABLE public.announcement_messages DROP CONSTRAINT IF EXISTS announcement_messages_message_check;
ALTER TABLE public.announcement_messages
  ADD CONSTRAINT announcement_messages_message_check CHECK (deleted_at IS NOT NULL OR char_length(btrim(message)) BETWEEN 1 AND 2000);

/** The class an announcement message belongs to (NULL if the caller isn't a member). */
CREATE OR REPLACE FUNCTION public.announcement_message_class(_message uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT a.class_id FROM public.announcement_messages m JOIN public.announcements a ON a.id = m.announcement_id
  WHERE m.id = _message AND (public.is_class_instructor(a.class_id) OR public.is_class_student(a.class_id))
$function$;

/** Sets my reaction (another emoji replaces it; the same one again or NULL removes it). */
CREATE OR REPLACE FUNCTION public.react_announcement_message(_message uuid, _emoji text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _m public.announcement_messages;
  _cur text;
BEGIN
  IF public.announcement_message_class(_message) IS NULL THEN RAISE EXCEPTION 'Message not found'; END IF;
  SELECT * INTO _m FROM public.announcement_messages WHERE id = _message;
  IF _m.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'This message was deleted.'; END IF;
  SELECT emoji INTO _cur FROM public.announcement_message_reactions WHERE message_id = _message AND user_id = auth.uid();
  IF _emoji IS NULL OR _emoji = _cur THEN
    DELETE FROM public.announcement_message_reactions WHERE message_id = _message AND user_id = auth.uid();
    RETURN NULL;
  END IF;
  IF _emoji NOT IN ('❤️', '😆', '😮', '😢', '😡', '👍') THEN RAISE EXCEPTION 'Unknown reaction'; END IF;
  INSERT INTO public.announcement_message_reactions (message_id, announcement_id, user_id, emoji)
  VALUES (_message, _m.announcement_id, auth.uid(), _emoji)
  ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji;
  RETURN _emoji;
END;
$function$;

/** Deletes a message for everyone: its author, or the class instructor. */
CREATE OR REPLACE FUNCTION public.delete_announcement_message(_message uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _m public.announcement_messages;
  _class uuid := public.announcement_message_class(_message);
BEGIN
  IF _class IS NULL THEN RAISE EXCEPTION 'Message not found'; END IF;
  SELECT * INTO _m FROM public.announcement_messages WHERE id = _message;
  IF _m.author_id <> auth.uid() AND NOT public.is_class_instructor(_class) THEN
    RAISE EXCEPTION 'You can only delete your own messages.';
  END IF;
  UPDATE public.announcement_messages SET message = '', deleted_at = now() WHERE id = _message AND deleted_at IS NULL;
  DELETE FROM public.announcement_message_reactions WHERE message_id = _message;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.announcement_message_class(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.react_announcement_message(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.delete_announcement_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.announcement_message_class(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.react_announcement_message(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_announcement_message(uuid) TO authenticated, service_role;
