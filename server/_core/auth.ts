import { PublicError, logFailure } from "./errors";
import { verifiedIdentity } from "./identity";
import type { Request } from "express";
import * as db from "../db";
import type { User } from "../../drizzle/schema";
import { createClient } from "@supabase/supabase-js";
import * as cookie from "cookie";
import crypto from "crypto";
import { TRPCError } from "@trpc/server";

// Initialize the Supabase backend client.
// The anon key is sufficient here — we only need to verify the user's JWT.
const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "";
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "";

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Supabase configuration is missing. Please configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY environment variables in your Render.com Dashboard (Environment tab)."
  );
}

const supabase = createClient(supabaseUrl, supabaseAnonKey);

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function authenticateRequest(req: Request): Promise<User | null> {
  // 1. Extract Bearer token from either Authorization header or cookie
  let token: string | undefined;

  // Try extracting from Authorization header first
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.split(" ")[1];
  }

  // Fallback: extract from cookie
  if (!token && req.headers.cookie) {
    try {
      const parsedCookies = cookie.parse(req.headers.cookie);
      token = parsedCookies["sb-access-token"];
    } catch (err) {
      logFailure("Auth");
    }
  }



  // If a token is asserted, we MUST verify it. Fail-closed.
  if (token) {
    // Check if token has been revoked (e.g., via logout)
    const tokenHash = hashToken(token);
    if (await db.isTokenRevoked(tokenHash)) {
      console.warn("[Auth] Rejected revoked token attempt");
      throw new PublicError({
        code: "UNAUTHORIZED",
        message: "Session token has been revoked",
      });
    }

    try {
      // 2. Verify token with Supabase
      const {
        data: { user: authUser },
        error,
      } = await supabase.auth.getUser(token);

      if (error || !authUser) {
        logFailure("auth.verify", 401);
        throw new PublicError({
          code: "UNAUTHORIZED",
          message: "Invalid or expired session token",
        });
      }

      const { email: userEmail } = verifiedIdentity(authUser);
      let user = await db.getUserByEmail(userEmail);

      // 5. Auto-create local record on first sign-in via Supabase.
      if (!user) {
        const userId = await db.createUser({
          email: userEmail,
          name:
            authUser.user_metadata?.full_name ||
            userEmail.split("@")[0],
        });
        await db.verifyUserEmail(userId);
        user = await db.getUserById(userId);
      }

      // 6. Reject banned users
      if (!user || user.isBanned === 1) {
        throw new PublicError({
          code: "FORBIDDEN",
          message: "Your account has been banned.",
        });
      }

      return user ?? null;
    } catch (err) {
      if (err instanceof TRPCError) {
        throw err;
      }
      logFailure("Auth");
      throw new PublicError({
        code: "UNAUTHORIZED",
        message: "Authentication service is currently unavailable.",
      });
    }
  }

  // If no token was asserted, we proceed as guest
  return null;
}
