-- Phase 7D. Aggregate triage only on the legacy pre-0004 schema.
-- An address match never authorizes an identity binding.
-- Use one session with unfiltered read access. Return aggregate counts only.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '4s';
SET LOCAL lock_timeout = '500ms';
SET LOCAL idle_in_transaction_session_timeout = '10s';

WITH subjects AS (
  SELECT u.id, lower(btrim(u.email)) AS address,
    u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= now()) AS active,
    EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider='google'
      AND i.identity_data->'email_verified'='true'::jsonb
      AND lower(i.identity_data->>'email')=lower(btrim(u.email))) AS google,
    EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider='email')
      AND coalesce(u.encrypted_password,'')<>'' AS password,
    EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id=u.id
      AND i.provider NOT IN ('google','email')) AS other_provider
  FROM auth.users u
), legacy AS (
  SELECT a.id, a.role, a."isBanned", a."isEmailVerified",
    lower(btrim(a.email)) ~ '^[^@[:space:]]+@vitstudent[.]ac[.]in$' AS institutional,
    count(s.id) AS candidates,
    bool_or(s.active AND (s.google OR s.password) AND NOT s.other_provider) AS evidence,
    bool_or(s.google) AS google, bool_or(s.password) AS password,
    EXISTS (SELECT 1 FROM public.deals d WHERE a.id IN (d."buyerId",d."sellerId")
      AND d.status NOT IN ('PAID','CANCELLED')) AS unsettled
  FROM public.users a LEFT JOIN subjects s ON s.address=lower(btrim(a.email))
  GROUP BY a.id
), assets AS (
  SELECT 'listing' AS kind, "imageUrl" AS url, "sellerId" AS owner FROM public.items
  UNION ALL
  SELECT 'review', "imageUrl", "userId" FROM public.item_rejections WHERE status='PENDING'
), origins AS (
  SELECT url, count(DISTINCT owner) AS owners, bool_or(kind='review') AS pending,
    substring(url from '^https://res[.]cloudinary[.]com/([^/]+)/image/') AS cloud
  FROM assets WHERE nullif(btrim(url),'') IS NOT NULL GROUP BY url
)
SELECT count(*)::int AS app_users,
  (SELECT count(*)::int FROM subjects) AS auth_users,
  (SELECT count(*)::int FROM subjects s WHERE NOT EXISTS (
    SELECT 1 FROM public.users a WHERE lower(btrim(a.email))=s.address)) AS auth_without_app,
  count(*) FILTER (WHERE candidates=0)::int AS no_candidate,
  count(*) FILTER (WHERE candidates>1)::int AS ambiguous,
  count(*) FILTER (WHERE institutional AND candidates=1 AND evidence)::int AS institutional_review,
  count(*) FILTER (WHERE institutional AND candidates=1 AND google)::int AS institutional_google,
  count(*) FILTER (WHERE institutional AND candidates=1 AND password)::int AS institutional_password,
  count(*) FILTER (WHERE NOT institutional)::int AS outside_domain,
  count(*) FILTER (WHERE NOT institutional AND unsettled)::int AS outside_domain_unsettled,
  count(*) FILTER (WHERE role='admin')::int AS privileged,
  count(*) FILTER (WHERE "isBanned"<>0)::int AS banned,
  count(*) FILTER (WHERE "isEmailVerified"<>1)::int AS locally_unverified,
  count(*) FILTER (WHERE unsettled)::int AS parties_with_open_deals,
  (SELECT count(*)::int FROM public.item_rejections WHERE status='PENDING') AS legacy_pending,
  (SELECT count(*)::int FROM origins WHERE cloud IS NOT NULL) AS cloud_references,
  (SELECT count(DISTINCT cloud)::int FROM origins) AS cloud_environments,
  (SELECT count(*)::int FROM origins WHERE cloud IS NOT NULL AND pending) AS cloud_pending,
  (SELECT count(*)::int FROM origins WHERE cloud IS NULL) AS other_references,
  (SELECT count(*)::int FROM origins WHERE owners>1) AS conflicting_media_owners
FROM legacy;

ROLLBACK;
