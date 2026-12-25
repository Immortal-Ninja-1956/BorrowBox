import { getTableColumns, getTableName, is, sql, Table } from "drizzle-orm";
import * as schema from "../drizzle/schema";
import { getDb } from "./db";

// Direct-push installations may have a separately reconciled migration journal.
// Check the objects used by this release before accepting traffic.
export async function checkSchema() {
  const db = await getDb();
  const rows = await db.execute<{ object: string }>(sql`
    SELECT c.relname || '.' || a.attname AS object
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p')
        AND a.attnum > 0 AND NOT a.attisdropped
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
