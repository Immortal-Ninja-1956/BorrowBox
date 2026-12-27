import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  const distPath = path.resolve(import.meta.dirname, "public");
  if (!fs.existsSync(path.join(distPath, "index.html"))) throw new Error("Missing client build");
  app.use(express.static(distPath, {
    setHeaders(res, file) {
      // Only Vite's content-hashed code and styles. Never HTML or uploads.
      if (path.dirname(file) === path.join(distPath, "assets") &&
          /-[\w-]{8}\.(?:js|css)$/.test(file)) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      }
    },
  }));

  // fall through to index.html if the file doesn't exist
  app.use("*", (_req, res) => {
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
