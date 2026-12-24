import { PublicError } from "./errors";
import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { authenticateSession } from "./auth";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  sessionHash?: string;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  const calls = opts.info?.calls;
  if (calls && calls.length > 20) {
    throw new PublicError({ code: "BAD_REQUEST", message: "Send at most 20 operations per request." });
  }
  const revocationOnly = calls?.length === 1 && calls[0].path === "auth.clearSession";
  const session = await authenticateSession(opts.req, revocationOnly);
  return {
    req: opts.req,
    res: opts.res,
    user: session?.user ?? null,
    sessionHash: session?.sessionHash,
  };
}
