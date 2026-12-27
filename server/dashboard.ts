import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNull,
  notInArray,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { items, deals } from "../drizzle/schema";
import { getDb } from "./db";
import * as view from "./responses";
import { protectedProcedure, router } from "./_core/trpc";

import { bounds, pageNumber } from "./pagination";

const snapshot = {
  isolationLevel: "repeatable read",
  accessMode: "read only",
} as const;
export const dashboardRouter = router({
  listings: protectedProcedure
    .input(z.object({ page: pageNumber }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      return db.transaction(async tx => {
        const mine = and(
          eq(items.sellerId, ctx.user.id),
          isNull(items.deletedAt)
        );
        const [stats] = await tx
          .select({ total: count() })
          .from(items)
          .where(mine);
        const info = bounds(input.page, stats.total, 6);
        const rows = await tx
          .select()
          .from(items)
          .where(mine)
          .orderBy(desc(items.createdAt), desc(items.id))
          .limit(6)
          .offset(info.offset);
        return { ...info, rows: view.listing.array().parse(rows) };
      }, snapshot);
    }),
  history: protectedProcedure
    .input(
      z.object({
        role: z.enum(["seller", "buyer"]),
        page: pageNumber,
        completed: pageNumber,
      })
    )
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      const id = ctx.user.id;
      const seller = input.role === "seller";
      const mine = eq(seller ? deals.sellerId : deals.buyerId, id);
      const active = notInArray(deals.status, ["PAID", "CANCELLED"]);
      const paid = eq(deals.status, "PAID");
      const urgent = inArray(deals.status, [
        "DISPUTED",
        "NEEDS_ATTENTION",
        "DELIVERED",
        "CONFIRMED",
      ]);
      return db.transaction(async tx => {
        const [stats] = await tx
          .select({
            active: sql<number>`count(*) filter (where ${active})::int`,
            completed: sql<number>`count(*) filter (where ${paid})::int`,
            urgent: sql<number>`count(*) filter (where ${urgent})::int`,
            polling: sql<boolean>`coalesce(bool_or(${deals.status} in ('DELIVERED','CONFIRMED')),false)`,
          })
          .from(deals)
          .where(mine);
        const current = bounds(input.page, stats.active, 5);
        const past = bounds(input.completed, stats.completed, 5);
        const load = async (done: boolean, offset: number) => {
          const rows = await tx
            .select({
              deal: deals,
              item: items,
              reviewed: sql<boolean>`exists(select 1 from reviews r where r."dealId"=${deals.id} and r."reviewerId"=${id})`,
            })
            .from(deals)
            .innerJoin(items, eq(deals.itemId, items.id))
            .where(and(mine, done ? paid : active))
            .orderBy(
              ...(done ? [] : [desc(urgent)]),
              desc(deals.createdAt),
              desc(deals.id)
            )
            .limit(5)
            .offset(offset);
          return rows.map(({ deal, item, reviewed }) => {
            const project = seller ? view.sellerDashboard : view.dashboard;
            const record = { ...deal, item };
            return { ...project(record), reviewed };
          });
        };
        return {
          current,
          past,
          urgent: stats.urgent,
          polling: stats.polling,
          rows: [
            ...(await load(false, current.offset)),
            ...(await load(true, past.offset)),
          ],
        };
      }, snapshot);
    }),
});
