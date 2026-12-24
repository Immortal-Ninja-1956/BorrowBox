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
  const session = await authenticateSession(opts.req);
  return {
    req: opts.req,
    res: opts.res,
    user: session?.user ?? null,
    sessionHash: session?.sessionHash,
  };
}
