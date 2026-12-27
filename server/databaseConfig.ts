import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { checkServerIdentity, type ConnectionOptions } from "node:tls";

// Pass parsed fields to both postgres.js and Drizzle Kit. Never pass through
// driver options from a URL or infer locality from a password or path.
export function databaseConfig(env: NodeJS.ProcessEnv = process.env) {
  try {
    const url = new URL(env.DATABASE_URL ?? "");
    const host = url.hostname.toLowerCase();
    const database = decodeURIComponent(url.pathname.slice(1));
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const port = Number(url.port || 5432);
    const local = (host === "localhost" || host === "127.0.0.1") && env.NODE_ENV !== "production";
    const mode = url.searchParams.get("sslmode");
    const caFile = env.DATABASE_CA_FILE;
    if (!["postgresql:", "postgres:"].includes(url.protocol) ||
        !/^[a-z0-9.-]+$/.test(host) || !user || !database || !port ||
        /[\/\0]/.test(database) || user.includes("\0") || password.includes("\0") ||
        (!local && !password) || url.hash || url.searchParams.size !== Number(mode !== null) ||
        (mode !== null && mode !== "require" && mode !== "verify-full" &&
         !(mode === "disable" && local && !caFile))) {
      throw new Error();
    }

    let ssl: false | ConnectionOptions = false;
    if (!local || caFile || mode === "verify-full" || mode === "require") {
      const ca = caFile ? readFileSync(caFile, "utf8") : undefined;
      if (ca !== undefined) new X509Certificate(ca);
      ssl = {
        rejectUnauthorized: true,
        minVersion: "TLSv1.2",
        servername: isIP(host) ? undefined : host,
        checkServerIdentity: (_, cert) => checkServerIdentity(host, cert),
        ...(ca && { ca }),
      };
    }
    return { host, port, user, password, database, ssl };
  } catch {
    throw new Error("Invalid database configuration. Check DATABASE_URL and DATABASE_CA_FILE.");
  }
}
