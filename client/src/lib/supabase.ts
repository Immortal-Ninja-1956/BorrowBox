import { AuthClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !/^https?:\/\//i.test(supabaseUrl) || !supabaseAnonKey) {
  throw new Error("Missing or invalid Supabase configuration");
}

// Explicitly retain the SDK's existing project-scoped key across the upgrade.
export const storageKey = "sb-" + new URL(supabaseUrl).hostname.split(".")[0] + "-auth-token";

// The browser uses only Supabase Auth. Marketplace operations go through tRPC.
export const supabase = {
  auth: new AuthClient({
    url: new URL("auth/v1", supabaseUrl.replace(/\/?$/, "/")).href,
    headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` },
    fetch: (input, init) => fetch(input, {
      ...init, signal: AbortSignal.any([AbortSignal.timeout(12000), ...(init?.signal ? [init.signal] : [])]),
    }),
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: "implicit",
    storageKey,
    storage: typeof window !== "undefined" ? window.localStorage : undefined,
    persistSession: true,
  }),
};
