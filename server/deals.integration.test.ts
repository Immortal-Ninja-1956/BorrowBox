import { transactionPool } from "./transactionPool";
import { cleanPhotos, registerPhoto } from "./media";
import { checkSchema } from "./schemaCheck";
import { randomBytes, randomUUID } from "node:crypto";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { runDistributedGuardedCleanupJob, closeDbConnection, expireOldDeals, sellerContact } from "./db";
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
    vi.stubEnv("PIN_PREVIOUS_KEYS", "");
    vi.stubEnv("PIN_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("DEAL_HMAC_SECRET", randomUUID());
    // Raw fixture inserts must use the same UTC convention as application writes.
    sql = postgres(url.href, { connection: { TimeZone: "UTC" }, onnotice: () => {} });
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

  it("enforces limits despite incorrect backend defaults and releases local settings", async () => {
    const raw = postgres(process.env.DATABASE_URL!, { max: 1, connection: {
      statement_timeout: 0, lock_timeout: 0, TimeZone: "Asia/Kolkata",
    } });
    const db = transactionPool(raw);
    try {
      const settings = "SELECT current_setting('statement_timeout') AS st, current_setting('lock_timeout') AS lt, current_setting('TimeZone') AS tz";
      expect((await db.unsafe(settings))[0]).toMatchObject({ st: "15s", lt: "5s", tz: "UTC" });
      await sql.begin(async holder => {
        await holder.unsafe("SELECT pg_advisory_xact_lock(7331)");
        await expect(db.begin(async tx => tx.unsafe("SELECT pg_advisory_xact_lock(7331)")))
          .rejects.toMatchObject({ code: "55P03" });
      });
      await expect(Promise.resolve(db.unsafe("SELECT pg_sleep(17)")))
        .rejects.toMatchObject({ code: "57014" });
      expect((await raw.unsafe(settings))[0]).toMatchObject({ st: "0", lt: "0", tz: "Asia/Kolkata" });
    } finally {
      await raw.end({ timeout: 1 });
    }
  }, 35000);

  it("serializes duplicate actions, preserves independent alerts and allows a cancelled retry", async () => {
    const f = await fixture();
    const race = async (op: () => Promise<unknown>) => {
      const results = await Promise.allSettled([op(), op()]);
      expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
      expect(results.find(r => r.status === "rejected")).toMatchObject({ reason: { code: expect.stringMatching(/CONFLICT|BAD_REQUEST/) } });
    };
    const itemId = f.itemId;
    await race(() => f.third.deals.create({itemId}));
    await race(() => f.buy.items.report({ itemId, reason: "Security Alert: Brute Force" }));
    await sql`INSERT INTO item_reports ("itemId","reporterId",reason,"securityAlert")
      VALUES (${itemId},${f.buyer.id},'alert',true),(${itemId},${f.buyer.id},'alert',true)`;
    expect(await sql`SELECT * FROM item_reports WHERE "itemId"=${itemId}`).toHaveLength(3);
    const reports = (await f.third.admin.getReports()).filter(r => r.itemId === itemId);
    expect(reports.filter(r => r.securityAlert)).toHaveLength(2);
    expect(reports.find(r => !r.securityAlert)?.reason).toBe("Security Alert: Brute Force");
    await f.buy.deals.cancel(f.key);
    const retry = await f.buy.deals.create({itemId});
    await f.sell.deals.updateStatus({...retry,status:"DELIVERED"});
    await f.buy.deals.confirmDelivery(retry);
    await f.buy.deals.markPaid(retry);
    await race(() => f.buy.reviews.create({...retry,rating:4}));
    expect(await f.buy.reviews.getByDeal(retry)).toHaveLength(1);
  });

  it("protects active history against seller and admin deletion and preserves terminal records", async () => {
    const f = await fixture();
    const id = f.itemId;
    for (const status of ["OPEN","Contacted","Shipped","DELIVERED","CONFIRMED","NEEDS_ATTENTION","DISPUTED"]) {
      await sql`UPDATE deals SET status=${status} WHERE id=${f.dealId}`;
      await expect(f.sell.items.delete({id})).rejects.toMatchObject({code:"CONFLICT"});
      await expect(f.third.admin.deleteItem({itemId:id})).rejects.toMatchObject({code:"CONFLICT"});
      expect((await f.item()).deletedAt).toBeNull();
    }
    await sql`UPDATE deals SET status='PAID',utr='123450000001' WHERE id=${f.dealId}`;
    await f.sell.items.delete({id});
    expect((await f.item()).deletedAt).not.toBeNull();
    expect((await f.buy.deals.getById({id:f.dealId})).utr).toBe("123450000001");
    await expect(f.buy.deals.create({itemId:id})).rejects.toThrow();
    const g = await fixture();
    await g.buy.deals.cancel(g.key);
    const results = await Promise.allSettled([g.sell.items.delete({id:g.itemId}),g.buy.deals.create({itemId:g.itemId})]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await g.deal()).status).toBe("CANCELLED");
  });

  it("skips a competing cleanup owner and rolls back and releases on error", async () => {
    const f = await fixture();
    await sql`UPDATE deals SET "createdAt"=now()-interval '4 days' WHERE id=${f.dealId}`;
    await sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(99887766)`;
      expect(await runDistributedGuardedCleanupJob()).toBe(false);
    });
    await sql`ALTER TABLE deal_events ADD CONSTRAINT fail_cleanup CHECK (false) NOT VALID`;
    try {
      expect(await runDistributedGuardedCleanupJob()).toBe(false);
      expect((await f.deal()).status).toBe("OPEN");
    } finally { await sql`ALTER TABLE deal_events DROP CONSTRAINT fail_cleanup`; }
    expect(await runDistributedGuardedCleanupJob()).toBe(true);
    expect((await f.deal()).status).toBe("CANCELLED");
    expect(await sql`SELECT * FROM pg_locks WHERE locktype='advisory' AND objid=99887766`).toHaveLength(0);
  });

  it.each([[null,null],["student@upi",null],[null,"Name"],["student@upi"," "],["student@upi","Name"]])(
    "provides payment instructions only for a complete seller profile (%s, %s)", async (id,name) => {
      const f = await fixture();
      await sql`UPDATE users SET "upiId"=${id}, "upiName"=${name} WHERE id=${f.seller.id}`;
      await f.deliver();
      await f.buy.deals.confirmDelivery(f.key);
      const {qrCode} = await f.buy.deals.getUpiQrCode(f.key);
      const [row] = await f.sell.deals.getBySeller();
      if (id && name?.trim()) {
        expect(row.paymentNote).toMatch(/^BBX-\d+-[a-z0-9]{6}$/i);
        expect(new URL(qrCode!).searchParams.get("tn")).toBe(row.paymentNote);
        await sql`UPDATE deals SET "upiQrCode"='upi://pay?tn=BBX-42' WHERE id=${f.dealId}`;
        expect((await f.sell.deals.getBySeller())[0].paymentNote).toBe("BBX-42");
      } else {
        expect(qrCode).toBeNull();
        expect(row.paymentNote).toBeNull();
      }
      await f.buy.deals.markPaid(f.key);
      expect((await f.deal()).status).toBe("PAID");
    });

  it("commits at most one UTR and denies replacement or cross-deal reuse", async () => {
    const f = await fixture();
    await f.buy.deals.raiseDispute(f.key);
    const submit = (utr: string) => f.buy.deals.submitUtr({...f.key,utr});
    const results = await Promise.allSettled([submit("991234567890"),submit("991234567891")]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const {utr,utrSubmittedAt} = await f.deal();
    expect(utrSubmittedAt).toBeTruthy();
    await expect(submit("991234567892")).rejects.toThrow();
    expect(await f.deal()).toMatchObject({utr,utrSubmittedAt});
    const g = await fixture();
    await g.buy.deals.raiseDispute(g.key);
    await expect(g.buy.deals.submitUtr({...g.key,utr})).rejects.toThrow();
    await expect(g.sell.deals.submitUtr({...g.key,utr:"991234567893"})).rejects.toThrow();
  });

  it("revalidates administrators and targets and rolls all writes back on audit failure", async () => {
    const f = await fixture();
    const admin = f.third.admin;
    const ban = (userId: number) => admin.banUser({userId,isBanned:1});
    const [peer] = await sql`INSERT INTO users(name,email,role) VALUES ('Peer',${randomUUID()},'admin') RETURNING id`;
    for (const id of [peer.id, f.other.id, 2147483647]) await expect(ban(id)).rejects.toThrow();
    await expect(f.buy.admin.banUser({userId:f.seller.id,isBanned:1})).rejects.toThrow();
    await expect(admin.updateReportStatus({reportId:2147483647,status:"RESOLVED"})).rejects.toThrow();
    await f.buy.items.report({itemId:f.itemId,reason:"Flag"});
    const [report] = await sql`SELECT id FROM item_reports WHERE "itemId"=${f.itemId}`;
    const {itemId} = await f.sell.items.create({title:"Other book",amount:"12"});
    await sql`ALTER TABLE admin_actions ADD CONSTRAINT fail_log CHECK(false) NOT VALID`;
    try {
      await expect(ban(f.buyer.id)).rejects.toThrow();
      await expect(admin.deleteItem({itemId})).rejects.toThrow();
      await expect(admin.deleteDeal(f.key)).rejects.toThrow();
      await expect(admin.updateReportStatus({reportId:report.id,status:"RESOLVED"})).rejects.toThrow();
      await expect(admin.recomputeTrustScores()).rejects.toThrow();
    } finally { await sql`ALTER TABLE admin_actions DROP CONSTRAINT fail_log`; }
    expect((await f.deal()).status).toBe("OPEN");
    expect((await sql`SELECT * FROM item_reports WHERE id=${report.id}`)[0].status).toBe("OPEN");
    expect((await sql`SELECT * FROM items WHERE id=${itemId}`)[0].deletedAt).toBeNull();
    expect(await sql`SELECT * FROM admin_actions WHERE "adminId"=${f.other.id}`).toHaveLength(0);
    await ban(f.buyer.id);
    await admin.deleteItem({itemId});
    await admin.updateReportStatus({reportId:report.id,status:"RESOLVED"});
    expect(await sql`SELECT * FROM admin_actions WHERE "adminId"=${f.other.id}`).toHaveLength(3);
    await sql`UPDATE users SET role='user' WHERE id=${f.other.id}`;
    await expect(ban(f.seller.id)).rejects.toMatchObject({code:"FORBIDDEN"});
  });

  it("requires current reviewed evidence for recovery and keeps it through cancellation", async () => {
    const f = await fixture();
    await f.buy.deals.raiseDispute(f.key);
    const review = async () => (await f.third.admin.frozenDeals()).find(d => d.id === f.dealId)!;
    const old = await review();
    await expect(f.third.admin.deleteDeal(f.key)).rejects.toThrow();
    await expect(f.buy.admin.frozenDeals()).rejects.toThrow();
    await f.buy.deals.submitUtr({...f.key,utr:"995512345678"});
    await expect(f.sell.deals.updateStatus({...f.key,status:"OPEN"})).rejects.toThrow();
    const resolve = (version: string) => f.third.admin.resolveFrozenDeal({decision:"CANCEL",...f.key, status:"DISPUTED", version, reason:"Both parties requested cancellation"});
    await expect(resolve(old.version)).rejects.toThrow();
    const latest = await review();
    expect(latest.evidenceAt).toBeTruthy();
    expect(JSON.stringify(latest)).not.toContain("995512345678");
    await resolve(latest.version);
    expect(await f.deal()).toMatchObject({status:"CANCELLED",utr:"995512345678"});
    expect((await sql`SELECT details FROM admin_actions WHERE "adminId"=${f.other.id}`)[0].details).toContain("Both parties");
    await expect(resolve(latest.version)).rejects.toThrow();
  });

  it("validates writes and pagination before persistence and enforces DB backstops", async () => {
    const f = await fixture();
    const id = f.itemId;
    for (const call of [
      () => f.sell.items.update({id,title:"   "}),
      () => f.sell.items.update({id,category:"x".repeat(101)}),
      () => f.sell.items.create({title:" ",amount:"10"}),
      () => f.buy.items.report({itemId:id,reason:"x".repeat(101)}),
      () => f.buy.items.report({itemId:id,reason:"   "}),
      () => f.buy.reviews.create({...f.key,rating:3.5}),
      () => f.buy.items.getAll({limit:1.1}),
      () => f.buy.items.getAll({offset:0.1}),
      () => f.buy.deals.getById({id:-1}),
      () => f.third.admin.banUser({userId:f.buyer.id,isBanned:2 as 1}),
    ]) await expect(call()).rejects.toMatchObject({code:"BAD_REQUEST"});
    await f.sell.items.update({id,condition:"Poor", title:"  学习  "});
    expect(await f.item()).toMatchObject({title:"学习",condition:"Poor"});
    await expect(sql`UPDATE items SET title=' ' WHERE id=${id}`).rejects.toMatchObject({code:"23514"});
    await expect(sql`UPDATE users SET "isBanned"=2 WHERE id=${f.buyer.id}`).rejects.toMatchObject({code:"23514"});
    await expect(sql`INSERT INTO reviews ("dealId","reviewerId","revieweeId",rating,role)
      VALUES (${f.dealId},${f.buyer.id},${f.seller.id},6,'buyer')`).rejects.toMatchObject({code:"23514"});
  });

  it("serializes reviews and full recomputation, excludes incomplete handovers and uses only paid snapshots", async () => {
    const f = await fixture();
    const userId = f.seller.id;
    const profile = () => f.buy.user.getPublicProfileById({userId});
    const stored = async () => (await sql`SELECT "trustScore" AS score FROM users WHERE id=${userId}`)[0].score;
    expect(await stored()).toBeNull();
    expect((await profile())?.trustScore).toEqual({averageRating:null,trustScore:null,totalReviews:0});
    const category = randomUUID();
    const price = () => f.buy.items.getPriceSuggestion({category});
    await f.sell.items.update({id:f.itemId,category, amount:"900.00"});
    await f.deliver();
    expect((await profile())?.completedDealsCount).toBe(0);
    await f.buy.deals.confirmDelivery(f.key);
    expect((await profile())?.completedDealsCount).toBe(0);
    await f.buy.deals.markPaid(f.key);
    await sql`INSERT INTO deals ("itemId","sellerId","buyerId",amount,status)
      VALUES (${f.itemId},${userId},${f.buyer.id},1,'CANCELLED'),(${f.itemId},${userId},${f.buyer.id},10000,'CANCELLED')`;
    await sql`INSERT INTO items ("sellerId",title,category,amount,status) VALUES (${userId},'No sale',${category},999,'SOLD')`;
    expect(await price()).toMatchObject({sampleCount:1,suggestedPrice:"150.25"});
    const {itemId} = await f.sell.items.create({title:"Second book",amount:"150.26",category,condition:"Poor"});
    const key = await f.buy.deals.create({itemId});
    await f.sell.deals.updateStatus({...key,status:"DELIVERED"});
    await f.buy.deals.confirmDelivery(key);
    await f.buy.deals.markPaid(key);
    await Promise.all([f.buy.reviews.create({...f.key,rating:2}), f.buy.reviews.create({...key,rating:5}),
      f.third.admin.recomputeTrustScores()]);
    expect(await stored()).toBe("3.50");
    expect(await profile())?.toMatchObject({completedDealsCount:2,trustScore:{totalReviews:2,averageRating:"3.5",trustScore:"3.50"}});
    expect(await price()).toMatchObject({sampleCount:2,suggestedPrice:"150.26",minPrice:"150.25",maxPrice:"150.26"});
    await sql`UPDATE users SET "trustScore"=1 WHERE id=${userId}`;
    await f.third.admin.recomputeTrustScores();
    expect(await stored()).toBe("3.50");
  });

  async function reopen(admin: ReturnType<typeof appRouter.createCaller>, dealId: number, status: "DISPUTED" | "NEEDS_ATTENTION") {
    const { version } = (await admin.admin.frozenDeals()).find(row => row.id === dealId)!;
    return admin.admin.resolveFrozenDeal({dealId, status, version, decision:"REOPEN", reason:"Issue resolved"});
  }

  it("excludes participating administrators, enforces reasons and restarts the expiry window", async () => {
    const f = await confirmed();
    await f.buy.deals.raiseDispute(f.key);
    await f.buy.deals.submitUtr({...f.key,utr:"998888777766"});
    await sql`UPDATE deals SET "createdAt"=now()-interval '7 days' WHERE id=${f.dealId}`;
    const row = (await f.third.admin.frozenDeals()).find(r=>r.id===f.dealId)!;
    await sql`UPDATE users SET role='admin' WHERE id=${f.seller.id}`;
    const participant = appRouter.createCaller({user:{...f.seller,role:"admin"}} as TrpcContext);
    const input = {...f.key, status:"DISPUTED", version:row.version, decision:"REOPEN", reason:"Reviewed"} as const;
    await expect(participant.admin.resolveFrozenDeal(input)).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(f.third.admin.resolveFrozenDeal({...input,reason:"  "})).rejects.toThrow();
    await sql`ALTER TABLE admin_actions ADD CONSTRAINT fail_reopen CHECK(false) NOT VALID`;
    try { await expect(f.third.admin.resolveFrozenDeal(input)).rejects.toThrow(); }
    finally { await sql`ALTER TABLE admin_actions DROP CONSTRAINT fail_reopen`; }
    expect((await f.deal()).status).toBe("DISPUTED");
    await f.third.admin.resolveFrozenDeal(input);
    await expireOldDeals();
    expect(await f.deal()).toMatchObject({status:"OPEN",buyerConfirmed:0,utr:"998888777766",upiQrCode:null});
    await expect(f.buy.deals.markPaid(f.key)).rejects.toThrow();
    expect(await sql`SELECT id FROM admin_actions WHERE action='REOPEN_DEAL' AND "targetId"=${f.dealId}`).toHaveLength(1);
  });

  it("applies reviewed edits once in place and scopes overrides to unchanged text", async () => {
    const f = await fixture();
    const id = f.itemId;
    const own = await photo(f.seller.id);
    await f.sell.items.update({id,mediaId:own.mediaId});
    await expect(f.sell.items.update({id,title:"History of alcohol regulation"})).rejects.toThrow();
    const [r] = await sql`SELECT * FROM item_rejections WHERE "userId"=${f.seller.id}`;
    expect(r).toMatchObject({origin:"edit",originalItemId:id,imageUrl:own.imageUrl});
    const rejectionId = r.id;
    await expect(f.third.admin.updateRejectionStatus({rejectionId,status:"APPROVED" as never})).rejects.toThrow();
    const approve = () => f.third.admin.approveRejection({rejectionId});
    const results = await Promise.allSettled([approve(),approve()]);
    expect(results.filter(r=>r.status==="fulfilled")).toEqual([{status:"fulfilled",value:{success:true,itemId:id}}]);
    expect(await f.item()).toMatchObject({title:r.title,approvedText:true,imageUrl:own.imageUrl});
    expect(await sql`SELECT id FROM items WHERE "sellerId"=${f.seller.id}`).toHaveLength(1);
    await f.sell.items.update({id,amount:"100"});
    await f.third.deals.create({itemId:id});
    await expect(f.sell.items.update({id,description:"kettle"})).rejects.toThrow();
    await f.sell.items.update({id,title:"Numerical Methods"});
    expect((await f.item()).approvedText).toBe(false);
    await f.buy.deals.cancel(f.key);
    await f.buy.deals.create({itemId:id});
    await expect(f.third.admin.updateRejectionStatus({rejectionId,status:"DISMISSED"})).rejects.toThrow();
  });

  it("refuses stale, legacy, dismissed and ineligible publications and rolls back failed approval", async () => {
    const f = await fixture();
    const id = f.itemId;
    const admin = f.third.admin;
    const approve = (rejectionId: number) => admin.approveRejection({rejectionId});
    await expect(f.sell.items.update({id,title:"Kettle"})).rejects.toThrow();
    await f.sell.items.update({id,title:"Drum kit"});
    await expect(f.sell.items.create({title:"Kettle",amount:"10"})).rejects.toThrow();
    const [edit,create] = await sql`SELECT * FROM item_rejections WHERE "userId"=${f.seller.id} ORDER BY id`;
    await expect(approve(edit.id)).rejects.toThrow();
    const [legacy] = await sql`INSERT INTO item_rejections ("userId",title,reason,amount)
      VALUES (${f.seller.id},'Book','legacy',10) RETURNING id`;
    await expect(approve(legacy.id)).rejects.toThrow();
    await admin.banUser({userId:f.seller.id,isBanned:1});
    await expect(approve(create.id)).rejects.toThrow();
    await admin.banUser({userId:f.seller.id,isBanned:0});
    await sql`UPDATE users SET "isEmailVerified"=0 WHERE id=${f.seller.id}`;
    await expect(approve(create.id)).rejects.toThrow();
    await sql`UPDATE users SET "isEmailVerified"=1 WHERE id=${f.seller.id}`;
    await sql`ALTER TABLE admin_actions ADD CONSTRAINT fail_approval CHECK(false) NOT VALID`;
    try { await expect(approve(create.id)).rejects.toThrow(); }
    finally { await sql`ALTER TABLE admin_actions DROP CONSTRAINT fail_approval`; }
    expect(await sql`SELECT id FROM items WHERE "sellerId"=${f.seller.id}`).toHaveLength(1);
    await admin.updateRejectionStatus({rejectionId:create.id,status:"DISMISSED"});
    await expect(approve(create.id)).rejects.toThrow();
    expect((await f.item()).title).toBe("Drum kit");
  });

  it("ignores stale persistent vision verdicts and bounds concurrent inserts", async () => {
    const cache = await import("./db");
    await sql`INSERT INTO image_vision_cache ("imageHash",safe,"createdAt") VALUES ('old',1,now()-interval '2 days')`;
    expect(await cache.getVisionCacheByHash("old")).toBeNull();
    await sql`INSERT INTO image_vision_cache ("imageHash",safe) SELECT md5(i::text),0 FROM generate_series(1,4097) i`;
    await Promise.all(["first","second"].map(imageHash=>cache.saveVisionCacheByHash({imageHash,safe:1})));
    expect((await sql`SELECT count(*)::int n FROM image_vision_cache`)[0].n).toBe(4096);
    expect((await cache.getVisionCacheByHash("second"))?.safe).toBe(1);
  });

  it("requires current checks on reuse and retains private evidence after replacement", async () => {
    const f = await fixture();
    const asset = await photo(f.seller.id);
    const {itemId} = await f.sell.items.create({title:"Book",amount:"5",mediaId:asset.mediaId});
    const {dealId} = await f.buy.deals.create({itemId});
    await f.sell.items.update({id:itemId,imageUrl:""});
    await sql`UPDATE media_assets SET "unusedSince"=now()-interval '2 days',"visionPolicy"='obsolete' WHERE id=${asset.mediaId}`;
    await expect(f.sell.items.create({title:"Book",amount:"5",mediaId:asset.mediaId})).rejects.toThrow();
    const remove = vi.fn();
    await cleanPhotos(drizzle(sql),remove);
    expect(remove.mock.calls.some(([row])=>row.id===asset.mediaId)).toBe(false);
    expect((await sql`SELECT "listingPhoto" FROM deals WHERE id=${dealId}`)[0].listingPhoto).toBe(asset.imageUrl);
    const unused = await photo(f.seller.id);
    const retired = await f.sell.items.create({title:"Book",amount:"5",mediaId:unused.mediaId});
    await f.sell.items.delete({id:retired.itemId});
    await cleanPhotos(drizzle(sql),remove);
    expect(remove.mock.calls.some(([row])=>row.id===unused.mediaId)).toBe(false);
    await sql`UPDATE media_assets SET "unusedSince"=now()-interval '25 hours' WHERE id=${unused.mediaId}`;
    await cleanPhotos(drizzle(sql),remove);
    expect(remove.mock.calls.some(([row])=>row.id===unused.mediaId)).toBe(true);
  });

  async function fixture() {
    const [seller, buyer, other] = await sql`
      INSERT INTO users (name,email,"upiId","upiName",role,"providerId","isEmailVerified") VALUES
      ('Seller', ${randomUUID()+'@vitstudent.ac.in'}, 'test@upi', 'Seller', 'user',${randomUUID()},1),
      ('Buyer', ${randomUUID()+'@vitstudent.ac.in'}, null, null, 'user',${randomUUID()},1),
      ('Other', ${randomUUID()+'@vitstudent.ac.in'}, null, null, 'admin',${randomUUID()},1) RETURNING *`;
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

  it.each(["UTC", "Asia/Kolkata", "America/New_York"])(
    "preserves instants with a %s database default", async zone => {
      await closeDbConnection();
      // Change only this suite's disposable database. Reconnect the application
      // so the test exercises the startup settings used by every pool member.
      await admin`ALTER DATABASE ${admin(database)} SET timezone TO ${admin(zone)}`;
      try {
        const before = Date.now();
        const f = await fixture();
        await f.deliver();
        await f.buy.messages.send({ ...f.key, text: "Time check" });
        const deal = await f.sell.deals.getById({ id: f.dealId });
        const [event] = await f.sell.deals.getEvents(f.key);
        const [message] = await f.sell.messages.getByDealId(f.key);
        await f.third.admin.banUser({ userId: f.buyer.id, isBanned: 1 });
        const audit = (await f.third.admin.getAuditLogs()).find(log => log.targetId === f.buyer.id);
        const after = Date.now();
        for (const instant of [deal.createdAt, event.timestamp, message.createdAt, audit?.timestamp]) {
          expect(instant).toBeInstanceOf(Date);
          expect(instant!.getTime()).toBeGreaterThanOrEqual(before);
          expect(instant!.getTime()).toBeLessThanOrEqual(after);
        }
        const [stored] = await sql`SELECT "createdAt"::text AS created, "updatedAt"::text AS updated
          FROM deals WHERE id = ${f.dealId}`;
        expect(Date.parse(stored.created + "Z")).toBe(deal.createdAt.getTime());
        expect(Date.parse(stored.updated + "Z")).toBeGreaterThanOrEqual(before);
        expect(Date.parse(stored.updated + "Z")).toBeLessThanOrEqual(after);
      } finally {
        await closeDbConnection();
        await admin`ALTER DATABASE ${admin(database)} RESET timezone`;
      }
    }
  );

  it("pages tied admin histories beyond 200 and keeps unresolved work discoverable", async () => {
    const f = await fixture();
    await expect(f.buy.admin.queues.users({page:1})).rejects.toMatchObject({code:"FORBIDDEN"});
    await sql`INSERT INTO users (name,email) SELECT 'fixture', n||'@example.invalid' FROM generate_series(1,225) n`;
    await sql`INSERT INTO item_reports ("itemId","reporterId",reason,"securityAlert")
      SELECT ${f.itemId},${f.buyer.id},'alert',true FROM generate_series(1,225)`;
    await sql`INSERT INTO admin_actions ("adminId",action,"targetId")
      SELECT ${f.other.id},'fixture',n FROM generate_series(1,225) n`;
    await sql`INSERT INTO item_rejections ("userId",title,reason)
      SELECT ${f.seller.id},'proposal','fixture' FROM generate_series(1,225)`;
    const q = f.third.admin.queues;
    for (const query of [q.users, q.audit, q.reports, q.rejections]) {
      const ids = new Set<number>();
      for (let page=1; page<=9; page++) {
        const result = await query({page});
        expect(result.total).toBeGreaterThanOrEqual(225);
        expect(result.rows).toHaveLength(25);
        for (const row of result.rows) ids.add(row.id);
      }
      expect(ids.size).toBe(225);
    }
    await sql`UPDATE item_reports SET status='RESOLVED' WHERE "itemId"=${f.itemId}`;
    await sql`UPDATE item_rejections SET status='DISMISSED' WHERE "userId"=${f.seller.id}`;
    const pending = {page:999,pending:true};
    expect((await q.reports(pending)).rows.every(r=>r.status==="OPEN")).toBe(true);
    expect((await q.rejections(pending)).rows.every(r=>r.status==="PENDING")).toBe(true);
  }, 20000);

  it("keeps compatibility contact and seller payment edits independent", async () => {
    const f = await fixture();
    const profile = () => sql`SELECT whatsapp,"whatsappVerified","upiId","upiName" FROM users WHERE id=${f.buyer.id}`.then(rows=>rows[0]);
    await f.buy.user.updateProfile({whatsapp:"+919876543210"});
    expect(await profile()).toMatchObject({whatsapp:"+919876543210",upiId:null});
    await sql`UPDATE users SET "whatsappVerified"=1 WHERE id=${f.buyer.id}`;
    await f.buy.user.updateProfile({upiId:"demo@upi",upiName:"Student"});
    expect(await profile()).toMatchObject({whatsappVerified:1,upiId:"demo@upi"});
    await f.buy.user.updateProfile({whatsapp:""});
    expect(await profile()).toMatchObject({whatsapp:null,whatsappVerified:0,upiId:"demo@upi"});
    await f.buy.user.updateProfile({upiId:null,upiName:null});
    expect(await profile()).toMatchObject({whatsapp:null,upiId:null,upiName:null});
    await expect(f.sell.user.updateProfile({upiName:null})).rejects.toMatchObject({code:"BAD_REQUEST"});
    expect(await f.third.system.notifyOwner({title:"test",content:"test"})).toMatchObject({success:false});
  });

  it("serves canonical discovery routes across the thousand-item boundary", async () => {
    const f = await fixture();
    const { discovery } = await import("./_core/discovery");
    const { default: express } = await import("express");
    const server = express().use(discovery("https://market.invalid")).listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error();
      const get = async (path:string) => {
        const response = await fetch("http://127.0.0.1:" + address.port + path);
        expect(response.status).toBe(200);
        return response.text();
      };
      expect(await get("/robots.txt")).toContain("Sitemap: https://market.invalid/sitemap.xml");
      expect(await get("/sitemap.xml")).toContain("https://market.invalid/item/" + f.itemId);
      await f.third.admin.banUser({ userId: f.seller.id, isBanned: 1 });
      expect(await get("/sitemap.xml")).not.toContain("/item/" + f.itemId + "<");
      expect((await f.buy.items.getAll({ sellerId: f.seller.id })).items).toEqual([]);
      expect(await f.buy.items.getBySeller({ sellerId: f.seller.id })).toEqual([]);
      expect(await f.buy.items.getById({ id: f.itemId })).toBeNull();
      expect((await f.buy.user.getPublicProfileById({ userId: f.seller.id }))?.activeListings).toEqual([]);
      expect((await f.buy.deals.getById({ id: f.dealId })).id).toBe(f.dealId);
      await f.third.admin.banUser({ userId: f.seller.id, isBanned: 0 });
      expect((await f.buy.items.getById({ id: f.itemId }))?.id).toBe(f.itemId);
      await sql`INSERT INTO items ("sellerId",title,amount)
        SELECT ${f.seller.id},'discovery '||n,25 FROM generate_series(1,1001) n`;
      expect(await get("/sitemap.xml")).toContain("https://market.invalid/sitemaps/2.xml");
      const first = await get("/sitemaps/1.xml");
      expect(first).toBe(await get("/sitemaps/1.xml"));
      const second = await get("/sitemaps/2.xml");
      const ids = Array.from((first + second).matchAll(/item\/(\d+)</g)).map(match=>Number(match[1]));
      expect(ids.length).toBeGreaterThan(1000);
      expect(ids).toEqual(Array.from(new Set(ids)).sort((a,b)=>a-b));
    } finally {
      server.close();
      await sql`DELETE FROM items WHERE "sellerId"=${f.seller.id} AND title LIKE 'discovery %'`;
    }
  });

  it("bounds large histories, preserves cursor ties and clamps shrinking pages", async () => {
    const f = await fixture();
    await sql`INSERT INTO messages ("dealId","senderId",text)
      SELECT ${f.dealId},${f.buyer.id},'fixture '||n FROM generate_series(1,3000) n`;
    const all = (await sql`SELECT id,"senderId",text,"createdAt" FROM messages WHERE "dealId"=${f.dealId} ORDER BY "createdAt",id`)
      .map(row => ({...row, createdAt: new Date(row.createdAt + "Z")}));
    const latest = await f.buy.messages.getByDealId(f.key);
    expect(latest).toEqual([...all.slice(-50)]);
    expect(JSON.stringify(latest).length).toBeLessThan(JSON.stringify(all).length / 50);
    expect(await f.buy.messages.getByDealId({...f.key,before:latest[0].id})).toEqual([...all.slice(-100,-50)]);
    const after = latest.at(-1)!.id;
    expect(await f.buy.messages.getByDealId({...f.key,after})).toEqual([]);
    await f.sell.messages.send({...f.key,text:"new"});
    expect(await f.buy.messages.getByDealId({...f.key,after})).toMatchObject([{text:"new"}]);
    await expect(f.third.messages.getByDealId({...f.key,after})).rejects.toMatchObject({code:"FORBIDDEN"});
    await sql`WITH listings AS (
      INSERT INTO items ("sellerId",title,amount)
      SELECT ${f.seller.id},'history '||n,25 FROM generate_series(1,3000) n RETURNING id
    ) INSERT INTO deals ("itemId","sellerId","buyerId",amount)
      SELECT id,${f.seller.id},${f.buyer.id},25 FROM listings`;
    const inventory = await f.sell.dashboard.listings({page:501});
    expect(inventory.rows).toHaveLength(1);
    await sql`UPDATE items SET "deletedAt"=now() WHERE id=${inventory.rows[0].id}`;
    expect(await f.sell.dashboard.listings({page:501})).toMatchObject({page:500,total:3000});
    const request = { role:"buyer" as const, page:601, completed:1 };
    const end = await f.buy.dashboard.history(request);
    expect(end.rows).toHaveLength(1);
    await f.buy.deals.cancel({dealId:end.rows[0].id});
    const clamped = await f.buy.dashboard.history(request);
    expect(clamped.current).toMatchObject({page:600,total:3000});
    expect(clamped.rows).toHaveLength(5);
    expect(JSON.stringify(clamped)).not.toMatch(/pinEncrypted|pinHash|test@upi/);
    expect((await f.sell.dashboard.history({...request,role:"seller"})).current.page).toBe(600);
  }, 20000);

  it("projects session, self, public and admin identities separately", async () => {
    const { sell, third, seller } = await fixture();
    const guest = appRouter.createCaller({ user: null } as TrpcContext);
    expect(await guest.auth.me()).toBeNull();
    await expect(guest.user.getProfile()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const keys = (obj: object | null) => Object.keys(obj!).sort();
    expect(keys(await sell.auth.me())).toEqual(["email", "id", "name", "role"]);
    expect(keys(await sell.user.getProfile())).toEqual(["email","id","name","role","upiId","upiName","whatsappVerified"]);
    const profile = await guest.user.getPublicProfileById({ userId: seller.id });
    expect(keys(profile)).toEqual(["activeListings","completedDealsCount","id","isEmailVerified","joinedAt","name","reviews","trustScore","whatsappVerified"]);
    await expect(sell.admin.getAllUsers()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(keys((await third.admin.getAllUsers())[0])).toEqual(["createdAt","email","id","isBanned","name","role","whatsappVerified"]);
  });

  it("exposes only scoped payment data in participant views", async () => {
    const { buy, sell, third, itemId, dealId, key, deliver } = await fixture();
    await deliver();
    await buy.deals.confirmDelivery(key);
    await expect(third.deals.getById({id:dealId})).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(await third.deals.getByItem({itemId})).toEqual([]);
    const buyer = await buy.deals.getById({id:dealId});
    expect(buyer.upiQrCode).toContain("am=150.25");
    expect(Object.keys(buyer).sort()).toEqual(["amount","buyerConfirmed","buyerId","createdAt","disputeCount","id","item","itemId","pinAttempts","pinLockedAt","sellerId","status","upiQrCode","utr"]);
    const others = [await sell.deals.getById({id:dealId}), ...await buy.deals.getByBuyer(),
      ...await sell.deals.getBySeller()];
    for (const caller of [buy, sell]) {
      const offers = await caller.deals.getByItem({ itemId });
      expect(Object.keys(offers[0]).sort()).toEqual(["buyerId", "id", "status"]);
    }
    for (const row of others) {
      expect(JSON.stringify(row)).not.toMatch(/pinHash|pinEncrypted|pinViewedAt|utrSubmittedAt|upi:\/\/|test@upi/);
      expect(row.utr).toBeNull();
    }
    await expect(sell.deals.getUpiQrCode(key)).rejects.toMatchObject({code:"FORBIDDEN"});
    await buy.deals.markPaid(key);
    const utr = String(Date.now()).slice(-12);
    await buy.deals.submitUtr({...key, utr});
    expect((await buy.deals.getById({id:dealId})).utr).toBe(utr);
    expect(JSON.stringify(await sell.deals.getById({id:dealId}))).not.toContain(utr);
    expect(JSON.stringify(await buy.deals.getByBuyer())).not.toContain(utr);
  });

  it("requires seller engagement and a verified number on this active deal", async () => {
    const { buy, sell, third, itemId, seller, buyer, key, deliver } = await fixture();
    const contact = (caller: typeof buy, id = itemId) => caller.user.getProfileById({ userId: seller.id, itemId: id });
    await sql`UPDATE users SET whatsapp='fixture' WHERE id=${seller.id}`;
    await sql`UPDATE users SET "whatsappVerified"=1 WHERE id=${seller.id}`;
    expect(await sellerContact(seller.id, buyer.id, itemId)).toBeNull();
    expect((await contact(buy))?.whatsapp).toBeNull();
    await deliver();
    expect((await contact(buy))?.whatsapp).toBeNull();
    expect(await sellerContact(seller.id, buyer.id, itemId)).toBe("fixture");
    expect(await sellerContact(seller.id, buyer.id, itemId + 1)).toBeNull();
    expect(await sellerContact(seller.id, seller.id, itemId)).toBeNull();
    expect((await contact(buy, itemId + 1))?.whatsapp).toBeNull();
    expect((await contact(third))?.whatsapp).toBeNull();
    expect((await contact(sell))?.whatsapp).toBeNull();
    expect((await buy.user.getProfileById({userId:seller.id}))?.whatsapp).toBeNull();
    await sql`UPDATE users SET "whatsappVerified"=0 WHERE id=${seller.id}`;
    expect(await sellerContact(seller.id, buyer.id, itemId)).toBeNull();
    expect((await contact(buy))?.whatsapp).toBeNull();
    await sql`UPDATE users SET "whatsappVerified"=1 WHERE id=${seller.id}`;
    await buy.deals.cancel(key);
    expect(await sellerContact(seller.id, buyer.id, itemId)).toBeNull();
    expect((await contact(buy))?.whatsapp).toBeNull();
  });

  it("never treats a buyer-only dispute as engagement and stops contact after payment", async () => {
    const { sell, buy, third, itemId, seller, buyer, key, deliver } = await fixture();
    const contact = () => buy.user.getProfileById({ userId: seller.id, itemId });
    await sql`UPDATE users SET whatsapp='fixture' WHERE id=${seller.id}`;
    await sql`UPDATE users SET "whatsappVerified"=1 WHERE id=${seller.id}`;
    await buy.deals.raiseDispute(key);
    expect(await sellerContact(seller.id, buyer.id, itemId)).toBeNull();
    expect((await contact())?.whatsapp).toBeNull();
    await reopen(third, key.dealId, "DISPUTED");
    await deliver();
    await buy.deals.confirmDelivery(key);
    expect((await contact())?.whatsapp).toBeNull();
    expect(await sellerContact(seller.id, buyer.id, itemId)).toBe("fixture");
    await buy.deals.markPaid(key);
    expect(await sellerContact(seller.id, buyer.id, itemId)).toBeNull();
    expect((await contact())?.whatsapp).toBeNull();
    await expect(sell.admin.getDealEvents()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("omits actor email from deal timelines", async () => {
    const { buy, sell, third, key, deliver } = await fixture();
    await deliver();
    const log = await third.admin.getDealEvents();
    expect(log[0]).not.toHaveProperty("actorEmail");
    for (const caller of [buy, sell, third]) {
      const events = await caller.deals.getEvents(key);
      expect(events[0]).not.toHaveProperty("actorEmail");
      expect(events[0].actorName).toBe("Seller");
    }
  });

  // Load the Vision SDK outside the assertion deadline and file/network spies.
  beforeAll(async () => { await import("./vision"); }, 30000);

  it("rejects unknown photo references before moderation or recording review", async () => {
    const { sell, buy, itemId, buyer, seller } = await fixture();
    const vision = vi.spyOn(await import("./vision"), "checkImageSafety").mockResolvedValue({ safe: true });
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected request"));
    const files = vi.spyOn((await import("node:fs")).promises, "readFile");
    try {
      for (const imageUrl of ["https://example.invalid/photo.png", "/uploads/unregistered.webp", "missing"]) {
        await expect(buy.items.create({ title: "Calculus Book", amount: "15", imageUrl })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await expect(sell.items.update({ id: itemId, imageUrl })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      }
      expect(vision).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
      expect(files).not.toHaveBeenCalled();
      expect(await sql`SELECT id FROM item_rejections WHERE "userId" IN (${seller.id},${buyer.id})`).toHaveLength(0);
    } finally {
      files.mockRestore();
      network.mockRestore();
      vision.mockRestore();
    }
  });

  async function photo(owner: number, safe = true) {
    return registerPhoto(drizzle(sql), owner, "local", { safe, reason: safe ? undefined : "Please choose another photo" },
      async id => "/uploads/bb_" + id + ".webp");
  }

  it("binds new media to its uploader, preserves unchanged legacy images and prevents transfer", async () => {
    const { sell, buy, itemId, seller, buyer, item } = await fixture();
    const legacy = "https://example.invalid/legacy.jpg";
    await sql`UPDATE items SET "imageUrl"=${legacy} WHERE id=${itemId}`;
    await sell.items.update({id:itemId, title:"Updated book", imageUrl:legacy});
    expect((await item()).imageUrl).toBe(legacy);
    await expect(buy.items.create({title:"Book", amount:"5", imageUrl:legacy})).rejects.toMatchObject({code:"BAD_REQUEST"});
    const own = await photo(seller.id);
    const other = await photo(buyer.id);
    await expect(sell.items.update({id:itemId, imageUrl:other.imageUrl})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(buy.items.create({title:"Book", amount:"5", imageUrl:own.imageUrl})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(sell.items.update({id:itemId, mediaId:other.mediaId})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(sell.items.update({id:itemId, mediaId:own.mediaId, imageUrl:legacy})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await sell.items.update({id:itemId, mediaId:own.mediaId});
    expect((await item()).imageUrl).toBe(own.imageUrl);
    const created = await buy.items.create({title:"Book", amount:"5", mediaId:other.mediaId});
    expect((await buy.items.getById({id:created.itemId}))?.imageUrl).toBe(other.imageUrl);
  });

  it("retains rejected media during review and protects approved listings", async () => {
    const { buy, third, buyer } = await fixture();
    const rejected = await photo(buyer.id, false);
    await expect(buy.items.create({title:"Book", amount:"5", imageUrl:rejected.imageUrl})).rejects.toMatchObject({code:"BAD_REQUEST"});
    const [record] = await sql`SELECT * FROM item_rejections WHERE "userId"=${buyer.id}`;
    expect(record.imageUrl).toBe(rejected.imageUrl);
    expect(await sql`SELECT id FROM items WHERE "imageUrl"=${rejected.imageUrl}`).toHaveLength(0);
    const remove = vi.fn();
    await cleanPhotos(drizzle(sql), remove);
    const approved = await third.admin.approveRejection({rejectionId:record.id});
    expect((await buy.items.getById({id:approved.itemId}))?.imageUrl).toBe(rejected.imageUrl);
    await cleanPhotos(drizzle(sql), remove);
    expect(remove).not.toHaveBeenCalled();
  });

  it("waits 24 hours after replacement, abandonment and dismissal and never removes a live photo", async () => {
    const { sell, seller, itemId, third } = await fixture();
    const first = await photo(seller.id);
    const next = await photo(seller.id);
    const abandoned = await photo(seller.id);
    const rejected = await photo(seller.id, false);
    await sell.items.update({id:itemId, imageUrl:first.imageUrl});
    await sell.items.update({id:itemId, imageUrl:next.imageUrl});
    await expect(sell.items.update({id:itemId, imageUrl:rejected.imageUrl})).rejects.toMatchObject({code:"BAD_REQUEST"});
    const [record] = await sql`SELECT * FROM item_rejections WHERE "userId"=${seller.id}`;
    await third.admin.updateRejectionStatus({rejectionId:record.id,status:"DISMISSED"});
    const remove = vi.fn();
    await cleanPhotos(drizzle(sql), remove);
    expect(remove).not.toHaveBeenCalled();
    await sql`UPDATE media_assets SET "unusedSince"=now()-interval '25 hours' WHERE "ownerId"=${seller.id}`;
    await Promise.all([cleanPhotos(drizzle(sql), remove), cleanPhotos(drizzle(sql), remove)]);
    expect(remove.mock.calls.map(([row])=>row.id).sort()).toEqual([first.mediaId, abandoned.mediaId, rejected.mediaId].sort());
    expect(await sql`SELECT id FROM media_assets WHERE "ownerId"=${seller.id}`).toEqual([{id:next.mediaId}]);
  });

  it("tracks partial uploads and prevents reuse during failed deletion and retry", async () => {
    const { buy, buyer } = await fixture();
    await expect(registerPhoto(drizzle(sql), buyer.id, "local", {safe:true}, async () => {
      throw new Error("storage offline");
    })).rejects.toThrow();
    const abandoned = await photo(buyer.id);
    const age = () => sql`UPDATE media_assets SET "unusedSince"=now()-interval '25 hours' WHERE "ownerId"=${buyer.id}`;
    await age();
    await cleanPhotos(drizzle(sql), async () => { throw new Error("unavailable"); });
    const rows = await sql`SELECT deleting FROM media_assets WHERE "ownerId"=${buyer.id}`;
    expect(rows).toHaveLength(2);
    expect(rows.every(row => row.deleting === 1)).toBe(true);
    await expect(buy.items.create({title:"Book", amount:"5", imageUrl:abandoned.imageUrl})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await age();
    const remove = vi.fn();
    await cleanPhotos(drizzle(sql), remove);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("takes a multipart upload through persistence, listing attachment, removal and cleanup", async () => {
    const { buy, buyer, seller, other } = await fixture();
    const { default: express } = await import("express");
    const { default: sharp } = await import("sharp");
    const { mkdtemp, readFile, rmdir } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "bb-photo-"));
    const auth = vi.spyOn(await import("./_core/auth"), "authenticateRequest").mockResolvedValue(buyer as never);
    const vision = vi.spyOn(await import("./vision"), "checkImageSafety").mockResolvedValue({safe:true});
    // Isolate this test's storage even on a developer machine with cloud settings.
    const cloudUrl = process.env.CLOUDINARY_URL;
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    process.env.CLOUDINARY_URL = "";
    process.env.CLOUDINARY_CLOUD_NAME = "";
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(dir);
    const store = await import("./storage");
    const { photos } = await import("./photoDelivery");
    cwd.mockRestore();

    const { uploadRouter } = await import("./upload");
    const app = express().use(photos).use(uploadRouter);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Loopback address required");
      const file = await sharp({create:{width:800,height:600,channels:3,background:"blue"}}).png().toBuffer();
      const form = new FormData();
      form.append("image", new Blob([new Uint8Array(file)], {type:"image/png"}), "book.png");
      const res = await fetch("http://127.0.0.1:" + address.port + "/api/upload", {method:"POST", body:form});
      expect(res.status).toBe(200);
      const {mediaId, imageUrl} = await res.json();
      expect(imageUrl).toBe("/uploads/bb_" + mediaId + ".webp");
      const filename = join(dir, imageUrl);
      expect(await readFile(filename)).toEqual(vision.mock.calls[0][0]);
      const thumbnail = (width: string, headers: Record<string, string> = {}) =>
        fetch("http://127.0.0.1:" + address.port + imageUrl + "?w=" + width, { headers });
      const get = async (actor: postgres.Row | null) => {
        auth.mockResolvedValue(actor as never);
        const response = await fetch("http://127.0.0.1:" + address.port + imageUrl);
        expect(response.headers.get("cache-control")).toContain("no-store");
        const content = Buffer.from(await response.arrayBuffer());
        if (response.ok) expect(content).toEqual(vision.mock.calls[0][0]);
        return response.status;
      };
      expect(await get(null)).toBe(404);
      expect(await get(seller)).toBe(404);
      expect(await get(other)).toBe(404);
      expect(await get(buyer)).toBe(200);
      const privatePhoto = await thumbnail("240", { Authorization: "Bearer owner" });
      expect(privatePhoto.headers.get("cache-control")).toBe("private, no-store");
      expect(Buffer.from(await privatePhoto.arrayBuffer())).toEqual(vision.mock.calls[0][0]);
      await expect(buy.items.create({title:"Kettle", amount:"5", mediaId})).rejects.toThrow();
      expect(await get(other)).toBe(200);
      const evidence = await thumbnail("240", { Authorization: "Bearer admin" });
      expect(evidence.status).toBe(200);
      expect(evidence.headers.get("cache-control")).toBe("private, no-store");
      expect(await get(null)).toBe(404);
      expect(await get(seller)).toBe(404);
      const [row] = await sql`SELECT id FROM item_rejections WHERE "imageUrl"=${imageUrl}`;
      const admin = appRouter.createCaller({user:other} as TrpcContext);
      await admin.admin.updateRejectionStatus({rejectionId:row.id,status:"DISMISSED"});
      expect(await get(other)).toBe(404);
      const {itemId} = await buy.items.create({title:"Book", amount:"5", mediaId});
      expect(await get(null)).toBe(200);
      expect((await thumbnail("241")).status).toBe(404);
      expect((await thumbnail("240&w=720")).status).toBe(404);
      const small = await thumbnail("240");
      expect(small.status).toBe(200);
      expect(small.headers.get("cache-control")).toBe("private, no-cache, must-revalidate");
      expect(small.headers.get("vary")).toContain("Authorization");
      expect(await sharp(Buffer.from(await small.arrayBuffer())).metadata())
        .toMatchObject({ format: "webp", width: 240, height: 180 });
      const validator = { "If-None-Match": small.headers.get("etag")! };
      expect((await thumbnail("240", validator)).status).toBe(304);
      expect((await thumbnail("480", validator)).status).toBe(200);
      await admin.admin.banUser({ userId: buyer.id, isBanned: 1 });
      expect(await get(null)).toBe(404);
      const banned = await thumbnail("240", validator);
      expect(banned.status).toBe(404);
      expect(banned.headers.get("cache-control")).toBe("private, no-store");
      await admin.admin.banUser({ userId: buyer.id, isBanned: 0 });
      expect(await get(null)).toBe(200);
      expect((await buy.items.getById({id:itemId}))?.imageUrl).toBe(imageUrl);
      await buy.items.update({id:itemId, imageUrl:""});
      expect(await get(null)).toBe(404);
      expect((await thumbnail("240", validator)).status).toBe(404);
      await cleanPhotos(drizzle(sql), store.removePhoto);
      await sql`UPDATE media_assets SET "unusedSince"=now()-interval '25 hours' WHERE id=${mediaId}`;
      await cleanPhotos(drizzle(sql), store.removePhoto);
      await expect(readFile(filename)).rejects.toMatchObject({code:"ENOENT"});
      await rmdir(join(dir, "uploads"));
      await rmdir(dir);
    } finally {
      server.close();
      if (cloudUrl === undefined) delete process.env.CLOUDINARY_URL;
      else process.env.CLOUDINARY_URL = cloudUrl;
      if (cloudName === undefined) delete process.env.CLOUDINARY_CLOUD_NAME;
      else process.env.CLOUDINARY_CLOUD_NAME = cloudName;

      auth.mockRestore();
      vision.mockRestore();
    }
  }, 15000);

  it("rejects a reachable database missing a quota table, trigger or history index", async () => {
    await checkSchema();
    for (const [change, restore] of [
      ["ALTER TABLE operation_limits RENAME TO absent_limits", "ALTER TABLE absent_limits RENAME TO operation_limits"],
      ["ALTER TABLE users DISABLE TRIGGER protect_account_identity", "ALTER TABLE users ENABLE TRIGGER protect_account_identity"],
      ["ALTER INDEX chat_history RENAME TO old_chat_history", "ALTER INDEX old_chat_history RENAME TO chat_history"],
    ]) {
      await sql.unsafe(change);
      try {
        await expect(checkSchema()).rejects.toThrow(/schema incompatible/);
      } finally {
        await sql.unsafe(restore);
      }
    }
    await checkSchema();
  });

  it("keeps ordered indexes for the production history queries", async () => {
    const rows = await sql`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public'`;
    for (const [name, table, field] of [
      ["chat_history", "messages", "dealId"],
      ["inventory_history", "items", "sellerId"],
      ["sale_history", "deals", "sellerId"],
      ["purchase_history", "deals", "buyerId"],
      ["recipient_history", "reviews", "revieweeId"],
    ]) {
      expect(rows.find(row => row.indexname === name)?.indexdef)
        .toContain(`ON public.${table} USING btree ("${field}", "createdAt", id)`);
    }
  });

  it("returns the correct seller for each listing in a multi-seller page", async () => {
    const f = await fixture();
    const search = "catalog" + randomBytes(6).toString("hex");
    const first = await f.sell.items.create({ title: search, amount: "10" });
    const second = await f.buy.items.create({ title: search, amount: "20" });
    const feed = await f.third.items.getAll({ search });
    expect(feed.items).toMatchObject([
      { id: second.itemId, sellerId: f.buyer.id, sellerName: "Buyer" },
      { id: first.itemId, sellerId: f.seller.id, sellerName: "Seller" },
    ]);
  });

  it("migrates a fresh database and can re-run migrations", async () => {
    await migrate(drizzle(sql), migrations);
    const tables = await sql`SELECT table_name FROM information_schema.tables WHERE table_schema='public'`;
    expect(tables).toHaveLength(15);
    expect(tables.map(t => t.table_name)).toContain("revoked_sessions");
    expect(tables.map(t => t.table_name)).toContain("media_assets");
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
      await old`UPDATE items SET "imageUrl"='legacy.jpg' WHERE id=1`;
      await old.begin(async tx => {
        for (const statement of updates[2].sql) await tx.unsafe(statement);
      });
      await old`INSERT INTO users (name,email,role) VALUES
        ('Legacy Admin','Admin@vitstudent.ac.in','admin'),
        ('Deleted User','deleted_user_3@deleted.invalid','user')`;
      await old`INSERT INTO items ("sellerId",title,amount) VALUES (3,'Retired',2)`;
      await old`INSERT INTO reviews ("dealId","reviewerId","revieweeId",rating,role)
        VALUES (2,2,1,5,'buyer')`;
      await old.begin(async tx => {
        for (const statement of updates[3].sql) await tx.unsafe(statement);
      });
      for (const statement of updates[4].sql) await old.unsafe(statement);
      await old`UPDATE users SET "whatsappVerified"=1, "whatsappOtpExpiresAt"=now() WHERE id=1`;
      for (const statement of updates[5].sql) await old.unsafe(statement);
      const upgradeOperations = () => old.begin(async tx => {
        for (const statement of updates[6].sql) await tx.unsafe(statement);
      });
      await old`INSERT INTO item_reports ("itemId","reporterId",reason) VALUES (1,2,'a'),(1,2,'b')`;
      await old`UPDATE deals SET "buyerId"=2 WHERE id IN (1,2)`;
      await old`INSERT INTO reviews ("dealId","reviewerId","revieweeId",rating,role) VALUES (2,2,1,4,'buyer')`;
      await expect(upgradeOperations()).rejects.toThrow(/review groups=1.*report groups=1.*interest groups=1/);
      expect(await old`SELECT * FROM reviews`).toHaveLength(2);
      expect(await old`SELECT * FROM item_reports`).toHaveLength(2);
      await old`UPDATE deals SET "buyerId"=NULL WHERE id=1`;
      await old`DELETE FROM reviews WHERE rating=4`;
      await old`UPDATE item_reports SET reason='Security Alert: Brute Force',
        description='Global PIN failure limit reached. PIN verification locked until the window resets.' WHERE reason='b'`;
      await old`INSERT INTO item_reports ("itemId","reporterId",reason,description) VALUES
        (1,2,'Security Alert: Brute Force','User 2 has exceeded the global PIN attempt limit (15 failed attempts across deals) and is locked for 1 hour.')`;
      await upgradeOperations();
      expect(await old`SELECT * FROM item_reports WHERE "securityAlert"`).toHaveLength(2);
      expect(await old`SELECT * FROM item_reports WHERE NOT "securityAlert"`).toHaveLength(1);
      for (const migration of updates.slice(7)) await old.begin(async tx => {
        for (const statement of migration.sql) await tx.unsafe(statement);
      });
      const legacy = await old`SELECT * FROM users ORDER BY id`;
      expect(legacy[1].trustScore).toBeNull();
      expect(legacy[0]).toMatchObject({ whatsappVerified: 0, whatsappOtp: null, whatsappOtpExpiresAt: null });
      expect(legacy.map(u => u.providerId)).toEqual([null, null, null]);
      expect(legacy[1]).toMatchObject({ id: 2, role: "admin", email: "Admin@vitstudent.ac.in" });
      expect(legacy[2].deletedAt).toBeInstanceOf(Date);
      expect(legacy[2].isBanned).toBe(1);
      expect(await old`SELECT id FROM items WHERE "sellerId"=3 AND "deletedAt" IS NOT NULL`).toHaveLength(1);
      expect(await old`SELECT id FROM items WHERE "sellerId"=1 AND "deletedAt" IS NULL`).toHaveLength(1);
      await expect(old`INSERT INTO users (name,email) VALUES ('Collision','admin@vitstudent.ac.in')`)
        .rejects.toMatchObject({ code: "23505" });
      expect(await old`SELECT r.rating FROM reviews r JOIN deals d ON d.id=r."dealId"
        JOIN items i ON i.id=d."itemId" WHERE d.status='PAID' AND i."sellerId"=r."revieweeId"`)
        .toMatchObject([{ rating: 5 }]);
      expect((await old`SELECT "imageUrl" FROM items WHERE id=1`)[0].imageUrl).toBe("legacy.jpg");
      expect(await old`SELECT id FROM media_assets`).toHaveLength(0);
      await expect(old`UPDATE deals SET status='PAID' WHERE id=3`).rejects.toMatchObject({ code: "23505" });
      expect(await old`SELECT id FROM deals`).toHaveLength(3);
    } finally {
      await old.end();
      await admin`DROP DATABASE ${admin(upgrade)}`;
    }
  }, 30000);


  it("records one receipt after delivery and rejects competing or unauthorized changes", async () => {
    const { sell, buy, third, key, dealId, deliver, deal, item, buyer } = await fixture();
    await expect(buy.deals.confirmDelivery(key)).rejects.toThrow();
    await expect(third.deals.cancel(key)).rejects.toThrow();
    await sell.deals.updateStatus({ dealId, status: "Shipped" });
    await deliver();
    await expect(sell.deals.confirmDelivery(key)).rejects.toThrow();
    const results = await Promise.allSettled([buy.deals.confirmDelivery(key), buy.deals.confirmDelivery(key)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await deal()).toMatchObject({ status: "CONFIRMED", buyerConfirmed: 1, pinViewedAt: null });
    expect((await deal()).upiQrCode).toContain("am=150.25");
    expect((await item()).status).toBe("DELIVERED");
    await expect(deliver()).rejects.toThrow();
    const events = await buy.deals.getEvents(key);
    expect(events.map(e => e.toStatus)).toEqual(["Shipped", "DELIVERED", "CONFIRMED"]);
    expect(events.at(-1)?.actorId).toBe(buyer.id);
  });

  it("serializes two sellers' actions on competing requests for one listing", async () => {
    const { sell, third, itemId, dealId } = await fixture();
    const second = await third.deals.create({ itemId });
    const results = await Promise.allSettled([dealId, second.dealId].map(id =>
      sell.deals.updateStatus({ dealId: id, status: "Shipped" })));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const records = await sql`SELECT status FROM deals WHERE "itemId"=${itemId}`;
    expect(records.map(d => d.status).sort()).toEqual(["CANCELLED", "Shipped"]);
    await expect(third.deals.create({ itemId })).rejects.toThrow();
  });

  it("rolls back deal and inventory writes when event insertion fails", async () => {
    const { deliver, item, deal } = await fixture();
    await sql`ALTER TABLE deal_events ADD CONSTRAINT simulate_failure CHECK (false) NOT VALID`;
    try {
      await expect(deliver()).rejects.toThrow();
      expect((await item()).status).toBe("OPEN");
      expect((await deal()).status).toBe("OPEN");
    } finally {
      await sql`ALTER TABLE deal_events DROP CONSTRAINT simulate_failure`;
    }
  });

  it.each(["buyer", "seller", "admin"])("reconciles a reservation cancelled by %s", async actor => {
    const { buy, sell, third, key, deliver, deal, item, seller, itemId } = await fixture();
    await deliver();
    const browse = async () => (await buy.items.getAll({ sellerId: seller.id })).items;
    expect(await browse()).toHaveLength(0);
    if (actor === "admin") await third.admin.deleteDeal(key);
    else await (actor === "buyer" ? buy : sell).deals.cancel(key);
    expect((await item()).status).toBe("OPEN");
    expect((await deal()).status).toBe("CANCELLED");
    await expect(deliver()).rejects.toThrow();
    expect((await buy.deals.getEvents(key)).at(-1)?.toStatus).toBe("CANCELLED");
    expect(await browse()).toMatchObject([{ id: itemId }]);
    await expect(buy.deals.create({ itemId })).resolves.toMatchObject({ success: true });
  });

  it.each(["OPEN", "Contacted", "Shipped"] as const)("expires stale %s once and records the event", async status => {
    const { itemId, dealId, deal, item, buy, key, seller } = await fixture();
    await sql`UPDATE deals SET status=${status}, "createdAt"=now()-interval '8 days',
      "updatedAt"=now()-interval '8 days' WHERE id=${dealId}`;
    await sql`UPDATE items SET status=${status} WHERE id=${itemId}`;
    await Promise.all([expireOldDeals(), expireOldDeals()]);
    expect((await deal()).status).toBe("CANCELLED");
    expect((await item()).status).toBe("OPEN");
    expect(await buy.deals.getEvents(key)).toHaveLength(1);
    expect((await buy.items.getAll({ sellerId: seller.id })).items).toMatchObject([{ id: itemId }]);
    await expect(buy.deals.create({ itemId })).resolves.toMatchObject({ success: true });
  });

  it("keeps a frozen shipped reservation unavailable during cleanup", async () => {
    const { sell, dealId, deal, item, buy, key } = await fixture();
    await sell.deals.updateStatus({ dealId, status: "Shipped" });
    await sql`UPDATE deals SET "updatedAt"=now()-interval '8 days',"pinAttempts"=1 WHERE id=${dealId}`;
    await expireOldDeals();
    expect((await deal()).status).toBe("NEEDS_ATTENTION");
    expect((await item()).status).toBe("Shipped");
    await expect(buy.deals.cancel(key)).rejects.toThrow();
  });


  it("keeps another reservation, a sale or a deleted listing unavailable on expiry", async () => {
    for (const state of ["reservation", "sale", "deleted"]) {
      const { itemId, dealId, item, deal, other, seller } = await fixture();
      await sql`UPDATE deals SET status='Shipped', "updatedAt"=now()-interval '8 days' WHERE id=${dealId}`;
      await sql`UPDATE items SET status=${state === "sale" ? "SOLD" : "Shipped"},
        "deletedAt"=${state === "deleted" ? new Date().toISOString() : null} WHERE id=${itemId}`;
      if (state !== "deleted") {
        await sql`INSERT INTO deals ("itemId","sellerId","buyerId",amount,status)
          VALUES (${itemId},${seller.id},${other.id},25,${state === "sale" ? "PAID" : "Shipped"})`;
      }
      await expireOldDeals();
      expect((await deal()).status).toBe("CANCELLED");
      expect((await item()).status).toBe(state === "sale" ? "SOLD" : "Shipped");
    }
  });

  it("serializes cancellation and dispute without a stale second transition", async () => {
    const { sell, buy, key, deliver, item, deal } = await fixture();
    await deliver();
    const results = await Promise.allSettled([sell.deals.cancel(key), buy.deals.raiseDispute(key)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const status = (await deal()).status;
    expect(["CANCELLED", "DISPUTED"]).toContain(status);
    expect((await item()).status).toBe(status === "CANCELLED" ? "OPEN" : "DELIVERED");
    expect((await buy.deals.getEvents(key)).map(e => e.toStatus)).toEqual(["DELIVERED", status]);
  });

  it("allows only one sale when legacy requests compete for the same listing", async () => {
    const { sell, buy, third, itemId, key, item } = await fixture();
    const second = await third.deals.create({ itemId });
    await sql`UPDATE deals SET status='CONFIRMED', "buyerConfirmed"=1 WHERE "itemId"=${itemId}`;
    await sql`UPDATE items SET status='DELIVERED' WHERE id=${itemId}`;
    const firstPin = await buy.deals.getMyDealPin(key);
    const secondPin = await third.deals.getMyDealPin(second);
    const results = await Promise.allSettled([
      sell.deals.confirmWithPin({ ...key, pin: firstPin.pin }),
      sell.deals.confirmWithPin({ dealId: second.dealId, pin: secondPin.pin }),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await item()).status).toBe("SOLD");
    expect(await sql`SELECT id FROM deals WHERE "itemId"=${itemId} AND status='PAID'`).toHaveLength(1);
    const loser = results[0].status === "fulfilled" ? second : key;
    await expect(sell.deals.confirmWithPin({ dealId: loser.dealId,
      pin: loser === key ? firstPin.pin : secondPin.pin })).rejects.toThrow();
    expect((await item()).status).toBe("SOLD");
  });


  it("completes the two-account purchase, records one deliberate reveal and permits review", async () => {
    const { sell, buy, third, key, itemId, seller, deliver, item, deal } = await fixture();
    await sell.deals.updateStatus({ ...key, status: "Shipped" });
    await deliver();
    await buy.deals.confirmDelivery(key);
    await buy.deals.getById({ id: key.dealId });
    expect((await buy.deals.getUpiQrCode(key)).qrCode).toContain("am=150.25");
    await expect(sell.deals.getMyDealPin(key)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(third.deals.getMyDealPin(key)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await deal()).pinViewedAt).toBeNull();
    const pins = await Promise.all([buy.deals.getMyDealPin(key), buy.deals.getMyDealPin(key)]);
    expect(pins.map(p => p.viewedBefore).sort()).toEqual([false, true]);
    expect(pins[0].pin).toMatch(/^\d{6}$/);
    expect(pins[1].pin).toBe(pins[0].pin);
    const viewed = (await deal()).pinViewedAt;
    expect(viewed).toBeTruthy();
    await buy.deals.getMyDealPin(key);
    expect((await deal()).pinViewedAt).toEqual(viewed);
    const input = { ...key, pin: pins[0].pin };
    await expect(buy.deals.confirmWithPin(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const results = await Promise.allSettled([sell.deals.confirmWithPin(input), sell.deals.confirmWithPin(input)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await deal()).status).toBe("PAID");
    expect((await item()).status).toBe("SOLD");
    expect((await buy.deals.getEvents(key)).at(-1)).toMatchObject({
      actorId: seller.id, fromStatus: "CONFIRMED", toStatus: "PAID",
    });
    await expect(buy.deals.getMyDealPin(key)).rejects.toThrow();
    await expect(buy.deals.cancel(key)).rejects.toThrow();
    await expect(third.admin.deleteDeal(key)).rejects.toThrow();
    await expect(third.deals.create({ itemId })).rejects.toThrow();
    await buy.reviews.create({ ...key, rating: 5 });
    expect(await sell.reviews.getByDeal(key)).toHaveLength(1);
  });

  it.each(["OPEN", "Contacted", "Shipped", "DELIVERED", "CONFIRMED", "DISPUTED", "NEEDS_ATTENTION", "CANCELLED", "PAID"] as const)(
    "refuses PIN access and completion without buyer confirmation in %s", async status => {
      const { buy, sell, key, dealId, itemId, deal } = await fixture();
      await sql`UPDATE deals SET status=${status} WHERE id=${dealId}`;
      await sql`UPDATE items SET status='DELIVERED' WHERE id=${itemId}`;
      await expect(buy.deals.getMyDealPin(key)).rejects.toThrow();
      await expect(sell.deals.confirmWithPin({ ...key, pin: "111111" })).rejects.toThrow();
      await expect(buy.deals.markPaid(key)).rejects.toThrow();
      expect(await deal()).toMatchObject({ status, pinAttempts: 0, pinViewedAt: null });
    },
  );

  it("preserves buyer completion after receipt without requiring a UPI profile", async () => {
    const { buy, sell, seller, buyer, key, deliver, item } = await fixture();
    await sql`UPDATE users SET "upiId"=null, "upiName"=null WHERE id=${seller.id}`;
    await deliver();
    await expect(buy.deals.markPaid(key)).rejects.toThrow();
    await buy.deals.confirmDelivery(key);
    expect((await buy.deals.getUpiQrCode(key)).qrCode).toBeNull();
    await expect(sell.deals.markPaid(key)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await buy.deals.markPaid(key);
    expect((await item()).status).toBe("SOLD");
    expect((await buy.deals.getEvents(key)).at(-1)?.actorId).toBe(buyer.id);
    await expect(buy.deals.markPaid(key)).rejects.toThrow();
  });

  it("never records a failed reveal or accepts a locked PIN", async () => {
    const { buy, sell, key, dealId, deliver, deal } = await fixture();
    await deliver();
    await buy.deals.confirmDelivery(key);
    const original = (await deal()).pinEncrypted;
    await sql`UPDATE deals SET "pinEncrypted"=null WHERE id=${dealId}`;
    await expect(buy.deals.getMyDealPin(key)).rejects.toThrow();
    expect((await deal()).pinViewedAt).toBeNull();
    await sql`UPDATE deals SET "pinEncrypted"=${original} WHERE id=${dealId}`;
    const { pin } = await buy.deals.getMyDealPin(key);
    const wrong = pin === "000000" ? "111111" : "000000";
    for (let i = 0; i < 3; i++) {
      await expect(sell.deals.confirmWithPin({ ...key, pin: wrong })).rejects.toThrow();
    }
    expect((await deal()).pinLockedAt).toBeTruthy();
    await expect(sell.deals.confirmWithPin({ ...key, pin })).rejects.toThrow(/locked/);
    expect((await deal()).status).toBe("CONFIRMED");
  });


  it("revalidates seller PIN completion against cancellation and leaves a consistent event trail", async () => {
    const { buy, sell, key, deliver, item, deal } = await fixture();
    await deliver();
    await buy.deals.confirmDelivery(key);
    const { pin } = await buy.deals.getMyDealPin(key);
    const results = await Promise.allSettled([
      sell.deals.confirmWithPin({ ...key, pin }), buy.deals.cancel(key),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const paid = results[0].status === "fulfilled";
    expect((await item()).status).toBe(paid ? "SOLD" : "OPEN");
    expect((await deal()).status).toBe(paid ? "PAID" : "CANCELLED");
    expect((await buy.deals.getEvents(key)).map(e => e.toStatus))
      .toEqual(["DELIVERED", "CONFIRMED", paid ? "PAID" : "CANCELLED"]);
  });

  it.each(["DISPUTED", "NEEDS_ATTENTION"] as const)("freezes payment in %s until a new handoff", async status => {
    const { buy, sell, third, key, dealId, deliver, deal } = await fixture();
    await deliver();
    await buy.deals.confirmDelivery(key);
    const previous = await buy.deals.getMyDealPin(key);
    const oldHash = (await deal()).pinHash;
    if (status === "DISPUTED") {
      await buy.deals.raiseDispute(key);
      expect((await deal()).pinHash).not.toBe(oldHash);
      expect((await deal()).pinViewedAt).toBeNull();
    } else {
      // A legacy attention flag can coexist with a previous receipt.
      await sql`UPDATE deals SET status='NEEDS_ATTENTION' WHERE id=${dealId}`;
    }
    await expect(buy.deals.getMyDealPin(key)).rejects.toThrow();
    await expect(buy.deals.markPaid(key)).rejects.toThrow();
    await expect(sell.deals.confirmWithPin({ ...key, pin: previous.pin })).rejects.toThrow();
    expect((await deal()).pinAttempts).toBe(0);
    expect((await buy.deals.getUpiQrCode(key)).qrCode).toBeNull();
    expect((await buy.deals.getById({ id: dealId })).upiQrCode).toBeNull();
    expect((await buy.deals.getByBuyer())[0].upiQrCode).toBeNull();
    await expect(buy.deals.confirmDelivery(key)).rejects.toThrow();
    await expect(deliver()).rejects.toThrow();
    await reopen(third, dealId, status);
    await deliver();
    expect(await deal()).toMatchObject({ buyerConfirmed: 0, upiQrCode: null });
    await expect(buy.deals.getMyDealPin(key)).rejects.toThrow();
    await expect(buy.deals.markPaid(key)).rejects.toThrow();
    await buy.deals.confirmDelivery(key);
    const replacement = await buy.deals.getMyDealPin(key);
    if (status === "DISPUTED") expect(replacement.viewedBefore).toBe(false);
    await sell.deals.confirmWithPin({ ...key, pin: replacement.pin });
    expect((await deal()).status).toBe("PAID");
  });

  async function confirmed() {
    const f = await fixture();
    await f.deliver();
    await f.buy.deals.confirmDelivery(f.key);
    const { pin } = await f.buy.deals.getMyDealPin(f.key);
    const failures = async () => (await sql`SELECT * FROM user_pin_failures WHERE "userId"=${f.seller.id}`)[0];
    const guess = (value = pin === "000000" ? "111111" : "000000") =>
      f.sell.deals.confirmWithPin({ ...f.key, pin: value });
    return { ...f, pin, failures, guess };
  }

  it("retains the third dispute cap across independent reopen and another PIN lock", async () => {
    const f = await fixture();
    await sql`UPDATE deals SET "disputeCount"=2 WHERE id=${f.dealId}`;
    await f.buy.deals.raiseDispute(f.key);
    await reopen(f.third, f.dealId, "DISPUTED");
    await f.deliver();
    await f.buy.deals.confirmDelivery(f.key);
    const { pin } = await f.buy.deals.getMyDealPin(f.key);
    const wrong = pin === "000000" ? "111111" : "000000";
    const guess = () => f.sell.deals.confirmWithPin({ ...f.key, pin: wrong });
    await expect(guess()).rejects.toThrow(/2 attempt/);
    await expect(guess()).rejects.toThrow(/1 attempt/);
    await expect(guess()).rejects.toThrow(/manual review/);
    await expect(guess()).rejects.toThrow(/manual review/);
    await expect(f.sell.deals.raiseDispute(f.key)).rejects.toThrow(/Dispute limit/);
    expect((await f.sell.deals.getBySeller())[0].canRaiseDispute).toBe(false);
    expect(await f.deal()).toMatchObject({ status: "CONFIRMED", pinAttempts: 3, disputeCount: 3 });
  });

  it("rejects the sixth PIN call before verification without recording another failure", async () => {
    const f = await confirmed();
    for (let i = 0; i < 5; i++) await expect(f.guess()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(f.guess(f.pin)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ operation: "pin.quota", status: 429 }));
      expect((await f.failures()).failureCount).toBe(3);
    } finally {
      log.mockRestore();
    }
  });

  it("rolls back generation and persistence failures, then admits one competing dispute", async () => {
    const f = await confirmed();
    await expect(f.guess()).rejects.toThrow(/2 attempt/);
    const before = await f.deal();
    await expect(f.third.deals.raiseDispute(f.key)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const key = process.env.PIN_ENCRYPTION_KEY!;
    try {
      process.env.PIN_ENCRYPTION_KEY = "";
      await expect(f.buy.deals.raiseDispute(f.key)).rejects.toThrow();
    } finally {
      process.env.PIN_ENCRYPTION_KEY = key;
    }
    expect(await f.deal()).toEqual(before);
    await sql`ALTER TABLE deals ADD CONSTRAINT fail_replacement CHECK ("disputeCount" = 0) NOT VALID`;
    try {
      await expect(f.buy.deals.raiseDispute(f.key)).rejects.toThrow();
    } finally {
      await sql`ALTER TABLE deals DROP CONSTRAINT fail_replacement`;
    }
    expect(await f.deal()).toEqual(before);
    expect(await f.buy.deals.getEvents(f.key)).toHaveLength(2);
    const results = await Promise.allSettled([
      f.buy.deals.raiseDispute(f.key), f.sell.deals.raiseDispute(f.key),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const after = await f.deal();
    expect(after).toMatchObject({ status: "DISPUTED", disputeCount: 1, pinAttempts: 0,
      pinLockedAt: null, pinViewedAt: null });
    expect(after.pinEncrypted).not.toBe(before.pinEncrypted);
    expect(after.pinHash).not.toBe(before.pinHash);
    expect((await f.failures()).failureCount).toBe(1);
    expect(await f.buy.deals.getEvents(f.key)).toHaveLength(3);
  });

  it("charges only three concurrent guesses and reports the committed remaining attempts", async () => {
    const f = await confirmed();
    const errors = await Promise.all(Array.from({ length: 4 }, () => f.guess().catch(e => e.message)));
    expect(errors).toEqual(expect.arrayContaining([
      expect.stringContaining("2 attempt"), expect.stringContaining("1 attempt"),
      expect.stringContaining("now locked"), expect.stringContaining("entry is locked"),
    ]));
    await expect(f.guess(f.pin)).rejects.toThrow(/locked/);
    expect((await f.deal()).pinAttempts).toBe(3);
    expect((await f.deal()).pinLockedAt).toBeTruthy();
    expect((await f.failures()).failureCount).toBe(3);
    await f.sell.deals.raiseDispute(f.key);
    expect(await f.deal()).toMatchObject({ pinLockedAt: null, pinAttempts: 0, pinViewedAt: null });
  });

  it("serializes global expiry, threshold and alert across listings", async () => {
    const f = await confirmed();
    const { itemId } = await f.sell.items.create({ title: "Linear Algebra Book", amount: "125" });
    const key = await f.buy.deals.create({ itemId });
    await f.sell.deals.updateStatus({ dealId: key.dealId, status: "DELIVERED" });
    await f.buy.deals.confirmDelivery({ dealId: key.dealId });
    const race = () => Promise.allSettled([f.guess(),
      f.sell.deals.confirmWithPin({ dealId: key.dealId, pin: "000000" })]);
    await sql`INSERT INTO user_pin_failures ("userId","failureCount","resetAt")
      VALUES (${f.seller.id},15,'2001-01-01')`;
    await race();
    const reset = await f.failures();
    expect(reset.failureCount).toBe(2);
    await sql`UPDATE user_pin_failures SET "failureCount"=14 WHERE "userId"=${f.seller.id}`;
    const results = await race();
    expect(results.filter(r => r.status === "rejected" && r.reason.code === "TOO_MANY_REQUESTS")).toHaveLength(1);
    expect(results.some(r => r.status === "rejected" && r.reason.message.includes("Global PIN limit reached"))).toBe(true);
    await expect(f.guess(f.pin)).rejects.toThrow(/Global PIN limit/);
    expect(await f.failures()).toMatchObject({ failureCount: 15, resetAt: reset.resetAt });
    const rows = await sql`SELECT "pinAttempts" FROM deals WHERE "sellerId"=${f.seller.id}`;
    expect(rows.map(r => r.pinAttempts).sort()).toEqual([1, 2]);
    expect(await sql`SELECT id FROM item_reports WHERE "reporterId"=${f.seller.id}`).toHaveLength(1);
  });

  it("rolls back counters on failed persistence and resets only after committed sale", async () => {
    const f = await confirmed();
    await sql`ALTER TABLE deals ADD CONSTRAINT fail_attempt CHECK ("pinAttempts" = 0) NOT VALID`;
    try {
      await expect(f.guess()).rejects.toThrow();
    } finally {
      await sql`ALTER TABLE deals DROP CONSTRAINT fail_attempt`;
    }
    expect(await f.failures()).toBeUndefined();
    expect((await f.deal()).pinAttempts).toBe(0);
    await expect(f.guess()).rejects.toThrow(/2 attempt/);
    await sql`ALTER TABLE items ADD CONSTRAINT fail_sale CHECK (status <> 'SOLD') NOT VALID`;
    try {
      await expect(f.guess(f.pin)).rejects.toThrow();
    } finally {
      await sql`ALTER TABLE items DROP CONSTRAINT fail_sale`;
    }
    expect((await f.deal()).status).toBe("CONFIRMED");
    expect(await f.buy.deals.getEvents(f.key)).toHaveLength(2);
    expect((await f.failures()).failureCount).toBe(1);
    await f.guess(f.pin);
    expect(await f.failures()).toBeUndefined();
  });

  it.each(["PAID", "CANCELLED"])("delivers incremental %s chat to the other participant", async status => {
    const f = await fixture();
    await f.sell.messages.send({ ...f.key, text: "before" });
    const [first] = await f.buy.messages.getByDealId(f.key);
    if (status === "PAID") {
      await f.deliver();
      await f.buy.deals.confirmDelivery(f.key);
      await f.buy.deals.markPaid(f.key);
    } else {
      await f.buy.deals.cancel(f.key);
    }
    await f.buy.messages.send({ ...f.key, text: "after" });
    expect(await f.sell.messages.getByDealId({ ...f.key, after: first.id })).toMatchObject([{ text: "after" }]);
    await expect(f.third.messages.getByDealId(f.key)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rechecks the buyer on receipt, cancellation, reveal and completion after a ban", async () => {
    const f = await fixture();
    await f.deliver();
    const restrict = (isBanned: 0 | 1) => f.third.admin.banUser({ userId: f.buyer.id, isBanned });
    await restrict(1);
    await expect(f.buy.deals.confirmDelivery(f.key)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(f.buy.deals.cancel(f.key)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(f.buy.messages.send({ ...f.key, text: "stale" })).rejects.toThrow();
    expect(await f.sell.messages.getByDealId(f.key)).toEqual([]);
    await restrict(0);
    await f.buy.deals.confirmDelivery(f.key);
    await restrict(1);
    await expect(f.buy.deals.getMyDealPin(f.key)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(f.buy.deals.markPaid(f.key)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await f.deal()).toMatchObject({ status: "CONFIRMED", pinViewedAt: null });
    expect((await f.item()).status).toBe("DELIVERED");
  });

  it("rechecks the actor and serializes a dispute against completion", async () => {
    const f = await confirmed();
    await sql`UPDATE users SET "isBanned"=1 WHERE id=${f.seller.id}`;
    await expect(f.guess(f.pin)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(f.sell.deals.raiseDispute(f.key)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await sql`UPDATE users SET "isBanned"=0 WHERE id=${f.seller.id}`;
    const results = await Promise.allSettled([f.guess(f.pin), f.buy.deals.raiseDispute(f.key)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const paid = results[0].status === "fulfilled";
    expect(await f.deal()).toMatchObject({ status: paid ? "PAID" : "DISPUTED", disputeCount: paid ? 0 : 1 });
    expect((await f.item()).status).toBe(paid ? "SOLD" : "DELIVERED");
    expect(await f.buy.deals.getEvents(f.key)).toHaveLength(3);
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
