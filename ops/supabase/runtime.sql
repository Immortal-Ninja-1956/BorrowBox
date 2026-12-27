-- Run once as migration owner after 0011. Provision the dedicated login separately.
DO $$
DECLARE
  tbl text;
  seq regclass;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='borrowbox_runtime'
      AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member='borrowbox_runtime'::regrole)
    OR has_schema_privilege('borrowbox_runtime','public','CREATE') THEN
    RAISE EXCEPTION 'Expected an isolated runtime login';
  END IF;
  GRANT USAGE ON SCHEMA public TO borrowbox_runtime;
  FOREACH tbl IN ARRAY ARRAY[
    'users','items','deals','messages','reviews','item_reports','revoked_tokens',
    'admin_actions','deal_events','image_vision_cache','item_rejections',
    'user_pin_failures','media_assets','revoked_sessions','operation_limits'
  ] LOOP
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid=format('public.%I',tbl)::regclass
        AND relrowsecurity AND relowner <> 'borrowbox_runtime'::regrole) THEN
      RAISE EXCEPTION 'Check ownership and RLS';
    END IF;
    EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO borrowbox_runtime',tbl);
    EXECUTE format('CREATE POLICY borrowbox_backend ON public.%I TO borrowbox_runtime USING (true) WITH CHECK (true)',tbl);
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid=format('public.%I',tbl)::regclass
               AND attname='id' AND NOT attisdropped) THEN
      seq := pg_get_serial_sequence(format('public.%I',tbl),'id')::regclass;
      IF seq IS NOT NULL THEN
        EXECUTE format('GRANT USAGE ON SEQUENCE %s TO borrowbox_runtime',seq);
      END IF;
    END IF;
  END LOOP;
END $$;
