import {
  aliasedTable,
  asc,
  desc,
  and,
  eq,
  inArray,
  isNull,
  ne,
  or,
  count,
} from "drizzle-orm";
import {
  users,
  item_reports,
  item_rejections,
  items,
  admin_actions,
  deals,
} from "../drizzle/schema";
import { getDb, requireAdmin, type Transaction } from "./db";
import { adminProcedure, router } from "./_core/trpc";
import { z } from "zod";
import { bounds, pageNumber } from "./pagination";

type Options = { limit?: number; offset?: number; pending?: boolean };

export async function getAllUsersAdmin(
  options: Options = {},
  tx?: Transaction
) {
  const db = tx ?? (await getDb());
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 100;
  return await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      isBanned: users.isBanned,
      createdAt: users.createdAt,
      whatsappVerified: users.whatsappVerified,
    })
    .from(users)
    .orderBy(desc(users.createdAt), desc(users.id))
    .limit(limit)
    .offset(offset);
}

export async function getAllItemReportsAdmin(
  options: Options = {},
  tx?: Transaction
) {
  const db = tx ?? (await getDb());
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 100;

  const reporters = aliasedTable(users, "reporters");
  const sellers = aliasedTable(users, "sellers");

  return await db
    .select({
      id: item_reports.id,
      itemId: item_reports.itemId,
      reporterId: item_reports.reporterId,
      securityAlert: item_reports.securityAlert,
      reason: item_reports.reason,
      description: item_reports.description,
      status: item_reports.status,
      createdAt: item_reports.createdAt,
      reporterName: reporters.name,
      reporterEmail: reporters.email,
      itemTitle: items.title,
      sellerId: items.sellerId,
      sellerName: sellers.name,
      sellerEmail: sellers.email,
      sellerBanned: sellers.isBanned,
      sellerRole: sellers.role,
    })
    .from(item_reports)
    .innerJoin(reporters, eq(item_reports.reporterId, reporters.id))
    .innerJoin(items, eq(item_reports.itemId, items.id))
    .innerJoin(sellers, eq(items.sellerId, sellers.id))
    .where(options.pending ? eq(item_reports.status, "OPEN") : undefined)
    .orderBy(desc(item_reports.createdAt), desc(item_reports.id))
    .limit(limit)
    .offset(offset);
}

export async function getAdminActions(
  limit = 100,
  tx?: Transaction,
  start = 0
) {
  const db = tx ?? (await getDb());
  const offset = start;
  const admins = aliasedTable(users, "admins");

  return await db
    .select({
      id: admin_actions.id,
      adminId: admin_actions.adminId,
      action: admin_actions.action,
      targetId: admin_actions.targetId,
      details: admin_actions.details,
      timestamp: admin_actions.timestamp,
      adminName: admins.name,
      adminEmail: admins.email,
    })
    .from(admin_actions)
    .innerJoin(admins, eq(admin_actions.adminId, admins.id))
    .orderBy(desc(admin_actions.timestamp), desc(admin_actions.id))
    .limit(limit)
    .offset(offset);
}

export async function getAllItemRejectionsAdmin(
  options: Options = {},
  tx?: Transaction
) {
  const db = tx ?? (await getDb());
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 100;
  const sellers = aliasedTable(users, "sellers");

  return await db
    .select({
      id: item_rejections.id,
      userId: item_rejections.userId,
      origin: item_rejections.origin,
      originalItemId: item_rejections.originalItemId,
      title: item_rejections.title,
      description: item_rejections.description,
      amount: item_rejections.amount,
      imageUrl: item_rejections.imageUrl,
      category: item_rejections.category,
      condition: item_rejections.condition,
      reason: item_rejections.reason,
      confidenceScores: item_rejections.confidenceScores,
      status: item_rejections.status,
      createdAt: item_rejections.createdAt,
      updatedAt: item_rejections.updatedAt,
      sellerName: sellers.name,
      sellerEmail: sellers.email,
    })
    .from(item_rejections)
    .innerJoin(sellers, eq(item_rejections.userId, sellers.id))
    .where(options.pending ? eq(item_rejections.status, "PENDING") : undefined)
    .orderBy(desc(item_rejections.createdAt), desc(item_rejections.id))
    .limit(limit)
    .offset(offset);
}
export async function getFrozenPage(adminId: number, page: number) {
  const db = await getDb();
  return db.transaction(
    async tx => {
      await requireAdmin(tx, adminId);
      const filter = and(
        inArray(deals.status, ["DISPUTED", "NEEDS_ATTENTION"]),
        ne(deals.sellerId, adminId),
        or(isNull(deals.buyerId), ne(deals.buyerId, adminId))
      );
      const [result] = await tx
        .select({ total: count() })
        .from(deals)
        .where(filter);
      const info = bounds(page, result.total, 25);
      const rows = await tx
        .select({
          id: deals.id,
          status: deals.status,
          updatedAt: deals.updatedAt,
          evidenceAt: deals.utrSubmittedAt,
          disputes: deals.disputeCount,
          itemId: deals.itemId,
        })
        .from(deals)
        .where(filter)
        .orderBy(asc(deals.updatedAt), asc(deals.id))
        .limit(25)
        .offset(info.offset);
      return {
        ...info,
        rows: rows.map(({ updatedAt, ...row }) => ({
          ...row,
          version: updatedAt.toISOString(),
        })),
      };
    },
    { isolationLevel: "repeatable read" }
  );
}

export async function getFrozenDeals(adminId: number) {
  return (await getFrozenPage(adminId, 1)).rows;
}

const request = z.object({ page: pageNumber, pending: z.boolean().optional() });
const snapshot = {
  isolationLevel: "repeatable read",
  accessMode: "read only",
} as const;
export const queues = router({
  frozen: adminProcedure
    .input(request)
    .query(({ ctx, input }) => getFrozenPage(ctx.user.id, input.page)),
  users: adminProcedure.input(request).query(async ({ input }) => {
    const db = await getDb();
    return db.transaction(async tx => {
      const [result] = await tx.select({ total: count() }).from(users);
      const info = bounds(input.page, result.total, 25);
      return {
        ...info,
        rows: await getAllUsersAdmin(
          { limit: 25, offset: info.offset, pending: input.pending },
          tx
        ),
      };
    }, snapshot);
  }),
  reports: adminProcedure.input(request).query(async ({ input }) => {
    const db = await getDb();
    return db.transaction(async tx => {
      const [result] = await tx
        .select({ total: count() })
        .from(item_reports)
        .where(input.pending ? eq(item_reports.status, "OPEN") : undefined);
      const info = bounds(input.page, result.total, 25);
      return {
        ...info,
        rows: await getAllItemReportsAdmin(
          { limit: 25, offset: info.offset, pending: input.pending },
          tx
        ),
      };
    }, snapshot);
  }),
  audit: adminProcedure.input(request).query(async ({ input }) => {
    const db = await getDb();
    return db.transaction(async tx => {
      const [result] = await tx.select({ total: count() }).from(admin_actions);
      const info = bounds(input.page, result.total, 25);
      return { ...info, rows: await getAdminActions(25, tx, info.offset) };
    }, snapshot);
  }),
  rejections: adminProcedure.input(request).query(async ({ input }) => {
    const db = await getDb();
    return db.transaction(async tx => {
      const [result] = await tx
        .select({ total: count() })
        .from(item_rejections)
        .where(
          input.pending ? eq(item_rejections.status, "PENDING") : undefined
        );
      const info = bounds(input.page, result.total, 25);
      return {
        ...info,
        rows: await getAllItemRejectionsAdmin(
          { limit: 25, offset: info.offset, pending: input.pending },
          tx
        ),
      };
    }, snapshot);
  }),
});
