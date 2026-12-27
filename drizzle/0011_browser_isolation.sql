-- BorrowBox only serves these objects through the application server.
-- Supabase default grants and its automatic RLS event trigger vary by project.
DO $$
DECLARE
  tbl text;
  seq regclass;
  browser name;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users','items','deals','messages','reviews','item_reports','revoked_tokens',
    'admin_actions','deal_events','image_vision_cache','item_rejections',
    'user_pin_failures','media_assets','revoked_sessions','operation_limits'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl);
    seq := NULL;
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = format('public.%I', tbl)::regclass
               AND attname = 'id' AND NOT attisdropped) THEN
      seq := pg_get_serial_sequence(format('public.%I', tbl), 'id')::regclass;
    END IF;
    IF seq IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', seq);
    END IF;
    FOR browser IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, browser);
      IF seq IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM %I', seq, browser);
      END IF;
      IF has_table_privilege(browser, format('public.%I', tbl), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         OR has_any_column_privilege(browser, format('public.%I', tbl), 'SELECT,INSERT,UPDATE,REFERENCES')
         OR (seq IS NOT NULL AND has_sequence_privilege(browser,seq,'USAGE,SELECT,UPDATE')) THEN
        RAISE EXCEPTION 'Unexpected inherited API privileges on %', tbl;
      END IF;
    END LOOP;
  END LOOP;
END $$;
