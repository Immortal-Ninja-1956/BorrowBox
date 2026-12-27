import { discovery } from "./discovery";
import { checkStoredSecrets } from "../pinMaintenance";
import { cleanPhotos } from "../media";
import { removePhoto } from "../storage";
import { logFailure, apiError } from "./errors";
import express from "express";
import { photos } from "../photoDelivery";
import { createServer } from "http";
import { closeVision } from "../vision";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic } from "./static";
import { uploadRouter } from "../upload";
import { probeLimit, transportLimit, failedAuthLimit, clearExpiredLimits } from "./limiter";
import { checkSchema } from "../schemaCheck";
import helmet from "helmet";
import cors from "cors";
import { runDistributedGuardedCleanupJob, getDb, databaseReady, closeDbConnection } from "../db";

const development = process.env.NODE_ENV === "development";
const host = development ? "127.0.0.1" : undefined;

export async function startServer(port: number) {
  const app = express();
  const server = createServer(app);

  if (development) {
    // Express also serves API and upload routes before Vite's own host checks.
    app.use((req, res, next) => {
      if (!/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(req.headers.host ?? "")) {
        res.sendStatus(403);
        return;
      }
      next();
    });
  }

  server.requestTimeout = 60000;
  server.headersTimeout = 15000;
  server.setTimeout(90000);
  let stopping = false;
  await checkSchema();
  await checkStoredSecrets("startup");

  // Configure CORS policy
  app.use(
    cors({
      origin: [
        "http://localhost:5173",
        "http://localhost:3000",
        process.env.FRONTEND_URL,
      ].filter(Boolean) as string[],
      credentials: true,
    })
  );

  // Set up security headers and CSP
  // In production: strict CSP with no unsafe-inline/unsafe-eval (Vite builds pure external JS)
  // In dev: relaxed CSP because Vite HMR injects inline scripts and uses eval for source maps
  const isProd = process.env.NODE_ENV === "production";
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", "data:", "blob:", "res.cloudinary.com", "images.unsplash.com"],
          connectSrc: [
            "'self'",
            "*.supabase.co",
            "https://api.resend.com",
            "https://fonts.googleapis.com",
            "https://fonts.gstatic.com",
          ],
          scriptSrc: isProd
            ? ["'self'"]
            : ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "data:", "https://fonts.gstatic.com", "https://fonts.googleapis.com"],
          frameSrc: ["'none'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
        },
      },
    })
  );

  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  // Only opt into a known, single trusted ingress that replaces forwarding headers.
  if (process.env.TRUST_SINGLE_PROXY === "true") app.set("trust proxy", 1);
  app.get("/api/live", probeLimit, (_req, res) => {
    res.set("Cache-Control", "no-store").status(stopping ? 503 : 200).json({ ok: !stopping });
  });
  app.get("/api/ready", probeLimit, async (_req, res) => {
    const ok = !stopping && await databaseReady() && !stopping;
    res.status(ok ? 200 : 503).json({ ok });
  });
  app.use(["/api", "/uploads", "/sitemap.xml", "/sitemaps"], transportLimit);
  app.use("/api", failedAuthLimit);
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ limit: "1mb", extended: true }));

  // Serve uploaded images
  app.use(photos);

  // Image upload endpoint
  app.use(uploadRouter);

  app.use(discovery(process.env.FRONTEND_URL || "http://localhost:" + port));

  app.use(
    "/api/trpc",
    createExpressMiddleware({ router: appRouter, createContext })
  );

  app.use(apiError);

  if (process.env.NODE_ENV === "development") {
    const { setupVite } = await import("./vite");
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host }, () => {
      server.off("error", reject);
      resolve();
    });
  });
  console.log("Listening on port", port);
  let running: Promise<void> | undefined;
  async function cleanup() {
    try {
      await clearExpiredLimits().catch(() => logFailure("limits.cleanup"));
      await runDistributedGuardedCleanupJob();
      const db = await getDb();
      if (db) await cleanPhotos(db, removePhoto);
    } catch (err) {
      logFailure("Distributed Scheduler");
    }
  }
  const cleanupInterval = setInterval(() => {
    running ??= cleanup().finally(() => { running = undefined; });
  }, 15 * 60 * 1000);

  function gracefulShutdown() {
    if (stopping) return;
    stopping = true;
    clearInterval(cleanupInterval);
    setTimeout(() => {
      logFailure("shutdown.timeout");
      server.closeAllConnections();
      process.exit(1);
    }, 10000).unref();
    server.close(async () => {
      try {
        await running;
        await Promise.all([closeDbConnection(), closeVision()]);
        console.log("Graceful shutdown complete.");
        process.exit(0);
      } catch {
        logFailure("shutdown");
        process.exit(1);
      }
    });
  }
  process.on("SIGTERM", gracefulShutdown);
  process.on("SIGINT", gracefulShutdown);
  server.on("error", () => { logFailure("listen"); gracefulShutdown(); });
}
