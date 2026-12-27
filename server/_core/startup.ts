export function startupConfig(env: NodeJS.ProcessEnv) {
  const port = env.PORT ?? "3000";
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error("Invalid PORT");
  if (env.TRUST_SINGLE_PROXY && !["true", "false"].includes(env.TRUST_SINGLE_PROXY))
    throw new Error("Invalid proxy setting");
  if (env.NODE_ENV === "production") {
    for (const raw of [env.FRONTEND_URL, env.VITE_SUPABASE_URL || env.SUPABASE_URL]) {
      const url = new URL(raw ?? "");
      if (url.protocol !== "https:" || url.origin !== raw?.replace(/\/$/, ""))
        throw new Error("Expected HTTPS origin");
    }
    env.FRONTEND_URL = new URL(env.FRONTEND_URL!).origin;
    if (!(env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY)?.trim()) throw new Error("Missing auth configuration");
    const cloud = [env.CLOUDINARY_CLOUD_NAME, env.CLOUDINARY_API_KEY, env.CLOUDINARY_API_SECRET];
    if (!env.CLOUDINARY_URL && cloud.some(Boolean) && !cloud.every(Boolean)) throw new Error("Incomplete storage settings");
  }
  return Number(port);
}
