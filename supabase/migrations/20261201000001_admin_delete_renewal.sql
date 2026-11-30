-- Applications & Renewals: the administrator can delete a renewal request. The person goes back to
-- "Not yet renewed" and can renew again; their account and current section are not touched.
-- (New instructor applicants are deleted with their whole account through admin_delete_user.)

CREATE OR REPLACE FUNCTION public.admin_delete_renewal(_renewal_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _r public.renewals;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Only administrators can delete renewals.'; END IF;
  SELECT * INTO _r FROM public.renewals WHERE id = _renewal_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'This renewal was already deleted.'; END IF;
  DELETE FROM public.renewals WHERE id = _renewal_id;
  PERFORM public.log_activity('enrollment',
    CASE WHEN _r.kind = 'instructor' THEN 'Instructor renewal deleted' ELSE 'Enrollment renewal deleted' END,
    COALESCE(NULLIF(_r.full_name, ''), (SELECT COALESCE(NULLIF(full_name, ''), email) FROM public.profiles WHERE id = _r.user_id), 'Unknown'),
    'Deleted');
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_delete_renewal(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_renewal(uuid) TO authenticated, service_role;
