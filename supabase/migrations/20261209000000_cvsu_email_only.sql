-- Only CvSU email addresses (@cvsu.edu.ph) can sign up. Accounts an administrator creates (admin-users
-- Edge Function, marked app_metadata.created_by_admin, which only the server can set) may use any email.
-- Supabase Auth calls this "before user created" hook for every new account: email/password sign-up
-- on the website or the mobile app, a first Google sign-in, and accounts made by an administrator.
-- Existing accounts are not affected. Enabled in config.toml under [auth.hook.before_user_created].
CREATE OR REPLACE FUNCTION public.hook_before_user_created(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
  _email text := lower(trim(COALESCE(event->'user'->>'email', '')));
BEGIN
  IF COALESCE(event->'user'->'app_metadata'->>'created_by_admin', '') = 'true' THEN
    RETURN '{}'::jsonb;
  END IF;
  IF _email LIKE '%@cvsu.edu.ph' AND _email NOT LIKE '%@%@%' THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'Only CvSU email addresses (@cvsu.edu.ph) can create an account.'
  ));
END;
$function$;

-- Only Supabase Auth may call it.
REVOKE EXECUTE ON FUNCTION public.hook_before_user_created(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hook_before_user_created(jsonb) TO supabase_auth_admin;
