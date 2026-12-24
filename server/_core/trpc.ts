import { chargeProcedure } from "./limiter";
import { AuthUnavailable, PublicError, logFailure } from "./errors";
import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "@shared/const";
import { initTRPC } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error, type }) {
    const { code, httpStatus } = shape.data;
    const intentional = error instanceof PublicError && !error.cause && httpStatus < 500;
    const requestId = intentional ? undefined : logFailure("rpc." + type, httpStatus);
    return {
      code: shape.code,
      message: intentional || error instanceof AuthUnavailable ? error.message : httpStatus >= 500 ? "Request failed. Please try again." : "Invalid request.",
      data: { code, httpStatus, requestId },
    };
  },
});

export const router = t.router;
const quota = t.middleware(async ({ ctx, path, type, next }) => {
  await chargeProcedure(ctx, path, type);
  return next();
});

export const publicProcedure = t.procedure.use(quota);

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new PublicError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser).use(quota);

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user || ctx.user.role !== "admin") {
      throw new PublicError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  })
).use(quota);
