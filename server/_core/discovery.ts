import { Router } from "express";
import { and, asc, eq, count } from "drizzle-orm";
import { items } from "../../drizzle/schema";
import { getDb, visibleListing } from "../db";
import { logFailure } from "./errors";

const privatePaths = [
  "/api/",
  "/uploads/",
  "/dashboard",
  "/confirm/",
  "/admin",
  "/profile",
  "/create-post",
  "/edit-post/",
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
];

export function discovery(origin: string) {
  const base = new URL(origin).origin;
  const router = Router();
  router.get("/robots.txt", (_req, res) => {
    res
      .type("text/plain")
      .send(
        [
          "User-agent: *",
          "Allow: /",
          ...privatePaths.map(path => "Disallow: " + path),
          "Sitemap: " + base + "/sitemap.xml",
          "",
        ].join("\n")
      );
  });
  // Split large catalogs into bounded documents. The public entry point
  // remains a regular sitemap for small catalogs and becomes an index above 1,000.
  router.get(["/sitemap.xml", "/sitemaps/:page.xml"], async (req, res) => {
    try {
      const db = await getDb();
      const visible = and(eq(items.status, "OPEN"), visibleListing());
      const raw = req.params.page;
      const page = raw === undefined ? 0 : Number(raw);
      if (
        !Number.isSafeInteger(page) ||
        page < 0 ||
        page > 50000 ||
        (raw !== undefined && (!page || String(page) !== raw))
      ) {
        res.sendStatus(404);
        return;
      }
      const xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
      const ns = ' xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';
      if (!page) {
        const [stats] = await db
          .select({ total: count() })
          .from(items)
          .where(visible);
        if (stats.total > 1000) {
          const pages = Math.min(50000, Math.ceil(stats.total / 1000));
          const links = Array.from(
            { length: pages },
            (_, i) =>
              "<sitemap><loc>" +
              base +
              "/sitemaps/" +
              (i + 1) +
              ".xml</loc></sitemap>"
          );
          res
            .type("application/xml")
            .send(
              xml + "<sitemapindex" + ns + links.join("\n") + "</sitemapindex>"
            );
          return;
        }
      }
      const rows = await db
        .select({ id: items.id, updatedAt: items.updatedAt })
        .from(items)
        .where(visible)
        .orderBy(asc(items.id))
        .limit(1000)
        .offset(Math.max(0, page - 1) * 1000);
      if (page && !rows.length) {
        res.sendStatus(404);
        return;
      }
      const links =
        page > 1
          ? []
          : ["/", "/marketplace"].map(
              path => "<url><loc>" + base + path + "</loc></url>"
            );
      for (const row of rows) {
        links.push(
          "<url><loc>" +
            base +
            "/item/" +
            row.id +
            "</loc><lastmod>" +
            row.updatedAt.toISOString() +
            "</lastmod></url>"
        );
      }
      res
        .type("application/xml")
        .send(xml + "<urlset" + ns + links.join("\n") + "</urlset>");
    } catch {
      logFailure("sitemap", 503);
      res.status(503).end();
    }
  });
  return router;
}
