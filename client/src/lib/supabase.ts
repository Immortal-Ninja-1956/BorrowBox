import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.error("Missing Supabase environment variables!");
}

// Explicitly retain the SDK's existing project-scoped key across the upgrade.
export const storageKey = "sb-" + new URL(supabaseUrl).hostname.split(".")[0] + "-auth-token";

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    fetch: (input, init) => fetch(input, {
      ...init, signal: AbortSignal.any([AbortSignal.timeout(12000), ...(init?.signal ? [init.signal] : [])]),
    }),
  },
  auth: {
    storageKey,
    storage: typeof window !== "undefined" ? window.localStorage : undefined,
    persistSession: true,
  },
});
