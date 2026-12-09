-- Accounts an administrator creates (admin-users Edge Function, marked app_metadata.created_by_admin,
-- which only the server can set) may use any email. Self sign-up stays @cvsu.edu.ph only.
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

REVOKE EXECUTE ON FUNCTION public.hook_before_user_created(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hook_before_user_created(jsonb) TO supabase_auth_admin;
