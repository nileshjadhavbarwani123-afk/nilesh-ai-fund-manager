import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const html = await readFile(new URL("index.html", root), "utf8");
const server = await readFile(new URL("server.mjs", root), "utf8");
const manifest = JSON.parse(await readFile(new URL("manifest.webmanifest", root), "utf8"));
const pkg = JSON.parse(await readFile(new URL("package.json", root), "utf8"));

test("Round 191 release metadata is aligned", () => {
  assert.match(html, /name="nilesh-release" content="Round 191"/);
  assert.match(html, /data-release="Round 191"/);
  assert.match(server, /release: "Round 191"/);
  assert.match(server, /Round 191 preview listening/);
  assert.match(manifest.description, /Round 191/);
  assert.match(pkg.name, /round191/);
});

test("legacy visible Round 189 and Round 168 release labels are gone", () => {
  assert.doesNotMatch(html, /ROUND 189 · MOBILE PAPER BUILD/);
  assert.doesNotMatch(html, /COMBINED SECURE BUILD · ROUND 168/);
});

test("simple panel updater is wired to main paper refresh", () => {
  assert.match(html, /function refreshSimpleDecisionPanel\(\)/);
  assert.match(html, /render\(\);saveState\(\);refreshSimpleDecisionPanel\(\)/);
  for (const id of ["simpleDecision", "simpleDecisionReason", "simpleTarget", "simpleStopLoss", "simplePnl"]) {
    assert.ok(html.includes(`id="${id}"`), `missing UI element ${id}`);
  }
});

test("missing or stale accepted snapshot fails closed to WAIT", () => {
  assert.match(html, /const feedHealthy=!!lastSnapshotAt&&Date\.now\(\)-lastSnapshotAt<=5000/);
  assert.match(html, /const decision=feedHealthy&&\/\^\(BUY CE\|BUY PE\|EXIT\)\$\/.test\(rawDecision\)\?rawDecision:'WAIT'/);
});

test("server health endpoint explicitly keeps Groww disconnected and live orders disabled", () => {
  assert.match(server, /groww: "not-connected"/);
  assert.match(server, /liveOrders: "disabled"/);
  assert.equal(server.includes("placeOrder"), false);
  assert.equal(server.includes("createOrder"), false);
});
