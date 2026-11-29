-- Questions on an activity: a class discussion under each activity (assignment), like the
-- announcement chat. The instructor is notified when someone asks; people who took part in the
-- thread are notified of new replies.

CREATE TABLE public.assignment_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  author_name text NOT NULL DEFAULT 'Class member',
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK (deleted_at IS NOT NULL OR char_length(btrim(message)) BETWEEN 1 AND 2000)
);
CREATE INDEX assignment_messages_thread ON public.assignment_messages (assignment_id, created_at);

-- Same author stamping as the announcement chat (author = the signed-in person, name from the profile).
CREATE TRIGGER assignment_messages_author BEFORE INSERT ON public.assignment_messages
  FOR EACH ROW EXECUTE FUNCTION public.set_announcement_message_author();

CREATE OR REPLACE FUNCTION public.is_assignment_member(_assignment uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.assignments a WHERE a.id = _assignment
                 AND (public.is_class_instructor(a.class_id) OR public.is_class_student(a.class_id)))
$function$;
REVOKE EXECUTE ON FUNCTION public.is_assignment_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_assignment_member(uuid) TO authenticated, service_role;

ALTER TABLE public.assignment_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Class members read activity questions" ON public.assignment_messages AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.is_assignment_member(assignment_id));
CREATE POLICY "Class members ask activity questions" ON public.assignment_messages AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (author_id = auth.uid() AND deleted_at IS NULL AND public.is_assignment_member(assignment_id));
REVOKE ALL ON public.assignment_messages FROM anon, authenticated;
GRANT SELECT, INSERT ON public.assignment_messages TO authenticated;
GRANT ALL ON public.assignment_messages TO service_role;

CREATE TABLE public.assignment_message_reactions (
  message_id uuid NOT NULL REFERENCES public.assignment_messages(id) ON DELETE CASCADE,
  assignment_id uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  emoji text NOT NULL CHECK (emoji IN ('❤️', '😆', '😮', '😢', '😡', '👍')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX assignment_message_reactions_thread ON public.assignment_message_reactions (assignment_id);
ALTER TABLE public.assignment_message_reactions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Class members read activity reactions" ON public.assignment_message_reactions AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.is_assignment_member(assignment_id));
REVOKE ALL ON public.assignment_message_reactions FROM anon, authenticated;
GRANT SELECT ON public.assignment_message_reactions TO authenticated;
GRANT ALL ON public.assignment_message_reactions TO service_role;

CREATE OR REPLACE FUNCTION public.react_assignment_message(_message uuid, _emoji text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _m public.assignment_messages;
  _cur text;
BEGIN
  SELECT * INTO _m FROM public.assignment_messages WHERE id = _message;
  IF NOT FOUND OR NOT public.is_assignment_member(_m.assignment_id) THEN RAISE EXCEPTION 'Message not found'; END IF;
  IF _m.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'This message was deleted.'; END IF;
  SELECT emoji INTO _cur FROM public.assignment_message_reactions WHERE message_id = _message AND user_id = auth.uid();
  IF _emoji IS NULL OR _emoji = _cur THEN
    DELETE FROM public.assignment_message_reactions WHERE message_id = _message AND user_id = auth.uid();
    RETURN NULL;
  END IF;
  IF _emoji NOT IN ('❤️', '😆', '😮', '😢', '😡', '👍') THEN RAISE EXCEPTION 'Unknown reaction'; END IF;
  INSERT INTO public.assignment_message_reactions (message_id, assignment_id, user_id, emoji)
  VALUES (_message, _m.assignment_id, auth.uid(), _emoji)
  ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji;
  RETURN _emoji;
END;
$function$;

/** Deletes a question or reply for everyone: its author, or the class instructor. */
CREATE OR REPLACE FUNCTION public.delete_assignment_message(_message uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _m public.assignment_messages;
  _class uuid;
BEGIN
  SELECT * INTO _m FROM public.assignment_messages WHERE id = _message;
  IF NOT FOUND OR NOT public.is_assignment_member(_m.assignment_id) THEN RAISE EXCEPTION 'Message not found'; END IF;
  SELECT class_id INTO _class FROM public.assignments WHERE id = _m.assignment_id;
  IF _m.author_id <> auth.uid() AND NOT public.is_class_instructor(_class) THEN RAISE EXCEPTION 'You can only delete your own messages.'; END IF;
  UPDATE public.assignment_messages SET message = '', deleted_at = now() WHERE id = _message AND deleted_at IS NULL;
  DELETE FROM public.assignment_message_reactions WHERE message_id = _message;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.react_assignment_message(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.delete_assignment_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.react_assignment_message(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_assignment_message(uuid) TO authenticated, service_role;

/** New question or reply: notify the instructor and everyone who already wrote in this thread (not the author). */
CREATE OR REPLACE FUNCTION public.notify_assignment_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _a public.assignments;
  _c public.classes;
  _to uuid;
  _preview text := left(regexp_replace(NEW.message, '\s+', ' ', 'g'), 120);
BEGIN
  SELECT * INTO _a FROM public.assignments WHERE id = NEW.assignment_id;
  SELECT * INTO _c FROM public.classes WHERE id = _a.class_id AND archived_at IS NULL;
  IF _c.id IS NULL THEN RETURN NEW; END IF;
  FOR _to IN
    SELECT DISTINCT u FROM (
      SELECT _c.instructor_id AS u
      UNION SELECT author_id FROM public.assignment_messages WHERE assignment_id = NEW.assignment_id AND deleted_at IS NULL
    ) x WHERE u IS NOT NULL AND u <> NEW.author_id
  LOOP
    PERFORM public.notify(_to, 'activity_message',
      CASE WHEN _to = _c.instructor_id THEN 'New chat on an activity' ELSE 'New reply in an activity chat' END,
      NEW.author_name || ' on “' || _a.title || '” · ' || _c.code || ': ' || _preview, _a.class_id, _a.id);
  END LOOP;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER assignment_messages_notify AFTER INSERT ON public.assignment_messages
  FOR EACH ROW EXECUTE FUNCTION public.notify_assignment_message();

ALTER PUBLICATION supabase_realtime ADD TABLE public.assignment_messages;
ALTER PUBLICATION supabase_realtime ADD TABLE public.assignment_message_reactions;
