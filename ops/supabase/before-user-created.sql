-- Separate owner approval required. Bind as a Before User Created hook.
-- Existing sign-ins, refresh and password recovery do not create a user.
CREATE FUNCTION public.borrowbox_before_user_created(event jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF event #>> '{user,app_metadata,provider}' IS DISTINCT FROM 'google'
     OR COALESCE(event #>> '{user,email}', '') !~* '^[^@[:space:]]+@vitstudent[.]ac[.]in$' THEN
    RETURN '{"error":{"http_code":403,"message":"Register with your VIT Google account."}}'::jsonb;
  END IF;
  RETURN '{}'::jsonb;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.borrowbox_before_user_created(jsonb) FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.borrowbox_before_user_created(jsonb) TO supabase_auth_admin;
