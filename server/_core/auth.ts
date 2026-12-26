import { AuthUnavailable, PublicError } from "./errors";
import { verifiedIdentity } from "./identity";
import type { Request } from "express";
import * as db from "../db";
import type { User } from "../../drizzle/schema";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { resolveAccount } from "../accounts";
import crypto from "crypto";


// Initialize the Supabase backend client.
// The anon key is sufficient here — we only need to verify the user's JWT.
const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "";
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "";

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Supabase configuration is missing. Please configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY environment variables in your Render.com Dashboard (Environment tab)."
  );
}

const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8000) }) },
});

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function invalid(): never {
  throw new PublicError({ code: "UNAUTHORIZED", message: "Invalid or expired session. Sign in again." });
}

const claims = z.object({
  sub: z.string().uuid(),
  session_id: z.string().uuid(),
  exp: z.number().int(),
  amr: z.array(z.object({ method: z.string() })).optional(),
});

// The payload is only used after getUser has verified this exact bearer.
function verifiedSession(token: string, subject: string) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) invalid();
    const jwt = claims.parse(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")));
    if (jwt.sub.toLowerCase() !== subject || jwt.exp <= Date.now() / 1000) invalid();
    return { sessionHash: hashToken("session:" + jwt.session_id.toLowerCase()),
      methods: jwt.amr?.map(entry => entry.method) ?? [] };
  } catch {
    return invalid();
  }
}

export async function authenticateSession(req: Request, revocationOnly = false) {
  const header = req.headers.authorization;
  if (header === undefined) return null;
  const token = /^Bearer ([^\s,]+)$/i.exec(header)?.[1];
  if (!token) invalid();

  const result = await supabase.auth.getUser(token).catch(() => { throw new AuthUnavailable("verify"); });
  if (result.error) {
    if ([400, 401, 403, 404, 422].includes(result.error.status ?? 0)) invalid();
    throw new AuthUnavailable("verify");
  }
  const user = result.data?.user;
  if (!user) invalid();
  // Revoking one's own verified session must remain possible after a ban,
  // eligibility loss or provisioning failure. It grants no application access.
  if (revocationOnly) {
    if (typeof user.id !== "string") invalid();
    return { sessionHash: verifiedSession(token, user.id.toLowerCase()).sessionHash, user: null };
  }
  const { subject, email } = verifiedIdentity(user);
  const { sessionHash, methods } = verifiedSession(token, subject);
  // Only Supabase-verified identity records can authorize a new account.
  // Reject ambiguous OAuth sessions even when an email login already exists.
  const oauth = methods.includes("oauth");
  if (!oauth && !methods.some(m => ["password", "recovery", "otp"].includes(m))) invalid();
  const identities = user.identities ?? [];
  const google = identities.filter(i => i.provider === "google");
  const data = google[0]?.identity_data;
  const verifiedGoogle = oauth && google.length === 1 &&
    identities.every(i => i.provider === "google" || i.provider === "email") &&
    google[0].user_id?.toLowerCase() === subject && data?.email_verified === true &&
    typeof data.email === "string" && data.email.toLowerCase() === email;
  if (oauth && !verifiedGoogle) {
    throw new PublicError({ code: "FORBIDDEN", message: "Use your verified VIT Google account." });
  }
  try {
    if (await db.isTokenRevoked(hashToken(token)) || await db.isSessionRevoked(sessionHash)) {
      throw new PublicError({ code: "UNAUTHORIZED", message: "Session revoked. Sign in again." });
    }
    const account = await resolveAccount(subject, email, user.user_metadata?.full_name, verifiedGoogle);
    return { user: account, sessionHash };
  } catch (error) {
    if (error instanceof PublicError) throw error;
    throw new AuthUnavailable("account");
  }
}

export async function authenticateRequest(req: Request): Promise<User | null> {
  return (await authenticateSession(req))?.user ?? null;
}
