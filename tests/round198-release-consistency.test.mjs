import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("Round 217 release metadata agrees across dashboard, health API, package and PWA", async () => {
  const [html, server, manifest, pkg, workflow] = await Promise.all([
    read("index.html"), read("server.mjs"), read("manifest.webmanifest"),
    read("package.json"), read(".github/workflows/round191-dashboard.yml")
  ]);
  assert.match(html, /name="nilesh-release" content="Round 217"/);
  assert.match(html, /<title>NILESH AI Fund Manager – Round 217<\/title>/);
  assert.match(html, /data-release="Round 217"/);
  assert.match(html, /<svg class="brand-mark"[\s\S]*?<\/svg>/);
  assert.doesNotMatch(html, /ROUND 19[0-7] · MOBILE PAPER BUILD|COMBINED SECURE BUILD · ROUND 19[0-7]/);
  assert.match(server, /release: "Round 217"/);
  assert.match(manifest, /Round 217 NIFTY paper dashboard/);
  assert.match(manifest, /"lang": "en-IN"/);
  assert.match(pkg, /nilesh-ai-fund-manager-round217/);
  assert.match(workflow, /NILESH_AI_Fund_Manager_Round_204\.zip/);
});

test("Round 217 release clearly keeps live broker routing disabled", async () => {
  const [html, server, readme] = await Promise.all([
    read("index.html"), read("server.mjs"), read("README.md")
  ]);
  assert.match(html, /LIVE ORDERS DISABLED|LIVE ORDERS OFF|NO LIVE ORDERS/);
  assert.match(server, /liveOrders: "DISABLED"/);
  assert.match(server, /orderRouting: "DISABLED"/);
  assert.match(readme, /Live broker orders: \*\*DISABLED\*\*/);
});
