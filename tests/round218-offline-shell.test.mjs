import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("dashboard registers a service worker on secure hosted origins", async () => {
  const html = await read("index.html");
  assert.match(html, /navigator\.serviceWorker\.register\('\.\/sw\.js'\)/);
});

test("offline shell caches only app shell and bypasses API responses", async () => {
  const sw = await read("sw.js");
  assert.match(sw, /APP_SHELL\s*=\s*\["\/", "\/index\.html", "\/manifest\.webmanifest", "\/icon-192\.svg"\]/);
  assert.match(sw, /url\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(sw, /return \(await caches\.match\("\/index\.html"\)\)/);
  assert.match(sw, /nilesh-ai-fund-manager-shell-/);
});

test("server serves service worker with revalidation instead of long cache lifetime", async () => {
  const server = await read("server.mjs");
  assert.match(server, /path\.basename\(resolved\) === "index\.html" \|\| path\.basename\(resolved\) === "sw\.js"/);
});
test("dashboard explains manual versus API-key-based Groww token renewal", async () => {
  const html = await read("index.html");
  assert.match(html, /Token renewal: MANUAL; replace GROWW_ACCESS_TOKEN in Render Environment/);
  assert.match(html, /server requests a fresh access token using API key \+ secret/);
});
test("dashboard does not expose inactive login or token-refresh controls", async () => {
  const html = await read("index.html");
  assert.doesNotMatch(html, /id="appLoginBtn"|id="appLogoutBtn"|id="growwRefreshBtn"|id="growwStatusBtn"/);
  assert.match(html, /Credentials are configured only in Render Environment/);
  assert.match(html, /API approval and Live Data entitlement are checked separately/);
});
