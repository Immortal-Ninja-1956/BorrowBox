// Run with node --import tsx from the isolated staging copy. No dotenv.
import postgres from "postgres";
import { databaseConfig } from "../server/databaseConfig.ts";
import { databaseSocket } from "../server/databaseSocket.ts";
import { boundedTransaction } from "../server/transactionPool.ts";
import { checkSchema } from "../server/schemaCheck.ts";
import { closeDbConnection } from "../server/db.ts";

let pool;
try {
  const ref = process.env.BORROWBOX_STAGING_REF;
  const config = databaseConfig();
  if (!/^[a-z0-9]{20}$/.test(ref ?? "") ||
      process.env.VITE_SUPABASE_URL !== "https://" + ref + ".supabase.co" ||
      config.user !== "borrowbox_runtime." + ref ||
      !config.host.endsWith(".pooler.supabase.com") || config.port !== 6543 ||
      !config.ssl || !process.env.DATABASE_CA_FILE || process.env.NODE_ENV !== "production" ||
      process.argv[2] !== "--approved-disposable-project") throw Error();

  pool = postgres({ ...config, socket: () => databaseSocket(config), prepare: false,
    max: 2, connect_timeout: 5, onnotice() {} });
  await checkSchema();
  for (let i=0; i<5; i++) {
    await boundedTransaction(pool, async tx => {
      await tx.unsafe("SET TRANSACTION READ ONLY");
      const [row] = await tx.unsafe(`
        SELECT current_user='borrowbox_runtime'
          AND current_setting('statement_timeout')='15s'
          AND current_setting('lock_timeout')='5s'
          AND current_setting('TimeZone')='UTC'
          AND current_setting('transaction_read_only')='on'
          AND (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon','authenticated'))=2 AS ok`);
      if (!row.ok) throw Error();
    });
  }
  console.log("Staging TLS, schema, runtime and transaction settings passed.");
  // Anonymous transaction-scoped locks. No data or permanent locks.
  async function cancellation(query, code) {
    try {
      await boundedTransaction(pool, async tx => {
        await tx.unsafe("SET TRANSACTION READ ONLY");
        await tx.unsafe(query);
      });
    } catch (error) {
      if (error.code === code) return;
      throw error;
    }
    throw Error();
  }
  await boundedTransaction(pool, async tx => {
    await tx.unsafe("SET TRANSACTION READ ONLY");
    await tx.unsafe("SELECT pg_advisory_xact_lock(77310001)");
    await cancellation("SELECT pg_advisory_xact_lock(77310001)", "55P03");
  });
  await cancellation("SELECT pg_sleep(17)", "57014");
  console.log("Staging lock and statement cancellation passed.");
} catch {
  console.error("Staging check failed. Confirm approved target, credentials, role, grants and limits privately.");
  process.exitCode = 1;
} finally {
  await closeDbConnection();
  await pool?.end({ timeout: 1 });
}
