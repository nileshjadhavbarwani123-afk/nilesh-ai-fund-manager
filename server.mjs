import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url || "/", "http://localhost").pathname;
    if (pathname === "/health" || pathname === "/api/health") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify({ ok: true, app: "NILESH AI Fund Manager", release: "Round 191", mode: "static-paper-preview", groww: "not-connected", liveOrders: "disabled" }));
      return;
    }

    const requested = pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
    const resolved = path.resolve(ROOT, "." + requested);
    if (!resolved.startsWith(ROOT + path.sep) && resolved !== ROOT) {
      res.writeHead(403); res.end("Forbidden"); return;
    }
    const info = await stat(resolved);
    if (!info.isFile()) { res.writeHead(404); res.end("Not found"); return; }
    const body = await readFile(resolved);
    res.writeHead(200, {
      "content-type": MIME[path.extname(resolved).toLowerCase()] || "application/octet-stream",
      "x-content-type-options": "nosniff",
      "cache-control": path.basename(resolved) === "index.html" ? "no-cache" : "public, max-age=3600"
    });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`NILESH AI Fund Manager Round 191 preview listening on ${PORT}`);
});
