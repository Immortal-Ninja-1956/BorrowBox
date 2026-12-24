import { randomBytes, randomUUID } from "node:crypto";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { closeDbConnection } from "./db";
import type { TrpcContext } from "./_core/context";

// Opt in explicitly. Never use the application's configured database for fixtures.
const testUrl = process.env.BORROWBOX_TEST_URL;
const migrations = { migrationsFolder: "./drizzle" };

describe.skipIf(!testUrl)("PostgreSQL deal lifecycle", () => {
  const database = "borrowbox_test_" + randomUUID().replaceAll("-", "");
  let admin: postgres.Sql;
  let sql: postgres.Sql;
  let created = false;

  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" ||
        url.pathname !== "/postgres" || !url.port || url.search || url.hash) {
      throw new Error("Use an isolated loopback PostgreSQL cluster with an explicit port and /postgres");
    }
    admin = postgres(url.href, { max: 1 });
    await admin`CREATE DATABASE ${admin(database)}`;
    created = true;
    url.pathname = "/" + database;
    vi.stubEnv("DATABASE_URL", url.href);
    vi.stubEnv("PIN_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("DEAL_HMAC_SECRET", randomUUID());
    sql = postgres(url.href, { onnotice: () => {} });
    await migrate(drizzle(sql), migrations);
  }, 30000);

  afterAll(async () => {
    await closeDbConnection();
    await sql?.end();
    vi.unstubAllEnvs();
    try {
      if (created) await admin`DROP DATABASE ${admin(database)}`;
    } finally {
      await admin?.end();
    }
  }, 30000);

  async function fixture() {
    const [seller, buyer, other] = await sql`
      INSERT INTO users (name,email,"upiId","upiName",role) VALUES
      ('Seller', ${randomUUID()}, 'test@upi', 'Seller', 'user'),
      ('Buyer', ${randomUUID()}, null, null, 'user'),
      ('Other', ${randomUUID()}, null, null, 'admin') RETURNING *`;
    const caller = (user: postgres.Row) => appRouter.createCaller({ user } as TrpcContext);
    const sell = caller(seller);
    const buy = caller(buyer);
    const third = caller(other);
    const { itemId } = await sell.items.create({ title: "Calculus Book", amount: "150.25" });
    const { dealId } = await buy.deals.create({ itemId });
    const key = { dealId };
    const deliver = () => sell.deals.updateStatus({ dealId, status: "DELIVERED" });
    const item = async () => (await sql`SELECT * FROM items WHERE id=${itemId}`)[0];
    const deal = async () => (await sql`SELECT * FROM deals WHERE id=${dealId}`)[0];
    return { sell, buy, third, key, itemId, dealId, deliver, item, deal, seller, buyer, other };
  }

  it("migrates a fresh database and can re-run migrations", async () => {
    await migrate(drizzle(sql), migrations);
    const tables = await sql`SELECT table_name FROM information_schema.tables WHERE table_schema='public'`;
    expect(tables).toHaveLength(12);
    const [columns] = await sql`SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_name='users' AND column_name IN ('whatsappOtp','emailOtp')
      AND character_maximum_length=64`;
    expect(columns.n).toBe(2);
  });

  it("supports an in-place upgrade of a populated 0000 schema", async () => {
    const [baseline, ...updates] = readMigrationFiles(migrations);
    expect(updates.length).toBeGreaterThan(0);
    // A separate temporary DB keeps the original schema and its public enums isolated.
    const upgrade = database + "_upgrade";
    await admin`CREATE DATABASE ${admin(upgrade)}`;
    const url = new URL(testUrl!);
    url.pathname = "/" + upgrade;
    const old = postgres(url.href, { onnotice: () => {} });
    try {
      for (const statement of baseline.sql) await old.unsafe(statement);
      await old`INSERT INTO users (name,email,"whatsappOtp") VALUES ('Legacy','legacy@example.invalid','123456')`;
      await old`INSERT INTO items ("sellerId",title,amount) VALUES (1,'Book',25)`;
      await old`INSERT INTO deals ("itemId","sellerId",amount) VALUES (1,1,25)`;
      const [align, sale] = updates;
      await old.begin(async tx => {
        for (const statement of align.sql) await tx.unsafe(statement);
      });
      const [record] = await old`SELECT "whatsappOtp","trustScore","deletedAt","disputeCount" FROM users,items,deals`;
      expect(record).toMatchObject({ whatsappOtp: "123456", trustScore: "5.00", deletedAt: null, disputeCount: 0 });
      // This is also the pre-Phase-1 db:push schema. A conflicting history
      // must fail the upgrade without choosing or deleting a winner.
      const installIndex = () => old.begin(async tx => {
        for (const statement of sale.sql) await tx.unsafe(statement);
      });
      await old`INSERT INTO deals ("itemId","sellerId",amount,status) VALUES
        (1,1,25,'PAID'), (1,1,25,'PAID')`;
      await expect(installIndex()).rejects.toMatchObject({ code: "23505" });
      expect(await old`SELECT id FROM deals WHERE status='PAID'`).toHaveLength(2);
      // Only the disposable fixture is reconciled here.
      await old`UPDATE deals SET status='CANCELLED' WHERE id=3`;
      await installIndex();
      await expect(old`UPDATE deals SET status='PAID' WHERE id=3`).rejects.toMatchObject({ code: "23505" });
      expect(await old`SELECT id FROM deals`).toHaveLength(3);
    } finally {
      await old.end();
      await admin`DROP DATABASE ${admin(upgrade)}`;
    }
  });

  it("enforces one paid deal per listing even for concurrent direct writes", async () => {
    const { itemId, seller, buyer, other } = await fixture();
    const results = await Promise.allSettled([buyer, other].map(user => sql`
      INSERT INTO deals ("itemId","sellerId","buyerId",amount,status)
      VALUES (${itemId},${seller.id},${user.id},150.25,'PAID')`));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find(r => r.status === "rejected")).toMatchObject({ reason: { code: "23505" } });
  });
});
