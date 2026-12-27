import { getTableColumns, getTableName, is, sql, Table } from "drizzle-orm";
import * as schema from "../drizzle/schema";
import { getDb } from "./db";

// Direct-push installations may have a separately reconciled migration journal.
// Check the objects used by this release before accepting traffic.
export async function checkSchema() {
  const db = await getDb();
  if (process.env.NODE_ENV === "production") {
    const [role] = await db.execute(sql`
      SELECT 1 FROM pg_roles r WHERE rolname=current_user AND rolname='borrowbox_runtime'
        AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
        AND NOT has_schema_privilege('public','CREATE')
        AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
        AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=r.oid)
    `);
    if (!role) throw new Error("Expected isolated BorrowBox runtime role");
  }
  const rows = await db.execute<{ object: string }>(sql`
    SELECT c.relname || '.' || a.attname AS object
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p')
        AND a.attnum > 0 AND NOT a.attisdropped AND c.relrowsecurity
        AND has_table_privilege(c.oid,'SELECT')
        AND has_table_privilege(c.oid,'INSERT')
        AND has_table_privilege(c.oid,'UPDATE')
        AND has_table_privilege(c.oid,'DELETE')
        AND (NOT row_security_active(c.oid) OR EXISTS (
          SELECT FROM pg_policy WHERE polrelid=c.oid AND polname='borrowbox_backend'
            AND polcmd='*' AND current_user::regrole=ANY(polroles)))
        AND (a.attname <> 'id' OR COALESCE(has_sequence_privilege(
          pg_get_serial_sequence(format('public.%I',c.relname),'id'),'USAGE'),true))
        AND NOT EXISTS (
          SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated')
          AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))
        )
    UNION ALL
    SELECT t.relname || '.' || i.relname
      FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
      JOIN pg_class t ON t.oid = x.indrelid
      WHERE t.relnamespace = 'public'::regnamespace AND x.indisvalid AND x.indisready
        AND (x.indisunique OR i.relname IN
          ('chat_history','inventory_history','sale_history','purchase_history','recipient_history'))
    UNION ALL
    SELECT 'users.' || tgname FROM pg_trigger
      WHERE tgrelid = 'public.users'::regclass AND tgenabled IN ('O','A')
    UNION ALL
    SELECT c.relname || '.' || conname FROM pg_constraint
      JOIN pg_class c ON c.oid = conrelid
      WHERE c.relnamespace = 'public'::regnamespace AND contype = 'c' AND convalidated
  `);
  const present = new Set(rows.map(row => row.object));
  const required = [
    "users.protect_account_identity", "users.users_invalidate_whatsapp",
    "users.users_normalized_email", "users.users_providerId_unique", "users.users_reservedEmail_unique",
    "deals.deals_one_paid_per_item", "deals.deals_utr_unique", "deals.interests_once",
    "reviews.reviews_once", "item_reports.reports_once",
    "users.users_ban_flag", "items.items_valid", "reviews.reviews_valid",
    "item_reports.reports_valid", "item_rejections.review_origin",
    "messages.chat_history", "items.inventory_history", "deals.sale_history",
    "deals.purchase_history", "reviews.recipient_history",
  ];
  for (const table of Object.values(schema)) {
    if (!is(table, Table)) continue;
    for (const column of Object.values(getTableColumns(table))) {
      required.push(getTableName(table) + "." + column.name);
    }
  }
  if (required.some(name => !present.has(name))) {
    throw new Error("Database schema incompatible with this release");
  }
}
