import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { createHash } from "node:crypto";

const root = new URL("../", import.meta.url);
let child;
let baseUrl;

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForHealth(url) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url + "/health");
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("Server did not become healthy within 10 seconds");
}

before(async () => {
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  const env = { ...process.env, PORT: String(port) };
  delete env.GROWW_ACCESS_TOKEN;
  delete env.GROWW_API_KEY;
  delete env.GROWW_API_SECRET;
  delete env.GROWW_LIVE_DATA_ENTITLED;
  delete env.APP_ORIGIN;
  child = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL(".", root),
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });
  await waitForHealth(baseUrl);
});

after(() => {
  if (child && !child.killed) child.kill("SIGTERM");
});

test("health endpoint reports service healthy and live orders disabled", async () => {
  const response = await fetch(baseUrl + "/health");
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "ok");
  assert.equal(body.liveOrders, "DISABLED");
});

test("Groww status fails closed when credentials and entitlement are absent", async () => {
  const response = await fetch(baseUrl + "/api/groww/status");
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "WAIT");
  assert.equal(body.configured, false);
  assert.equal(body.authCheck, "MISSING");
  assert.equal(body.authError, null);
  assert.equal(body.liveDataEntitled, false);
  assert.equal(body.strategyAuthorization, false);
  assert.equal(body.orderRouting, "DISABLED");
});

test("expiry lookup requires server-side authentication", async () => {
  const response = await fetch(baseUrl + "/api/groww/expiries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}"
  });
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.error, "GROWW_AUTH_NOT_CONFIGURED");
  assert.equal(body.orderRouting, "DISABLED");
});

test("live quote is blocked without confirmed live-data entitlement", async () => {
  const response = await fetch(baseUrl + "/api/groww/quote", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ exchangeSymbol: "NSE_NIFTY2600025000CE" })
  });
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.equal(body.error, "LIVE_DATA_SUBSCRIPTION_REQUIRED");
  assert.equal(body.orderRouting, "DISABLED");
});

test("NIFTY underlying quote is blocked without confirmed live-data entitlement", async () => {
  const response = await fetch(baseUrl + "/api/groww/underlying-quote", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}"
  });
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.equal(body.error, "LIVE_DATA_SUBSCRIPTION_REQUIRED");
  assert.equal(body.orderRouting, "DISABLED");
});

test("invalid JSON is rejected safely", async () => {
  const response = await fetch(baseUrl + "/api/groww/expiries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{"
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.error, "INVALID_JSON");
});

test("untrusted browser origin is rejected", async () => {
  const response = await fetch(baseUrl + "/api/groww/status", {
    headers: { origin: "https://attacker.invalid" }
  });
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.equal(body.error, "ORIGIN_NOT_ALLOWED");
});

test("dashboard is served over the backend", async () => {
  const response = await fetch(baseUrl + "/");
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /NILESH AI Fund Manager/);
  assert.match(html, /PAPER ONLY/);
});

test("unknown POST routes cannot be mistaken for successful actions", async () => {
  const response = await fetch(baseUrl + "/api/orders", { method: "POST" });
  assert.equal(response.status, 405);
});

test("paper journal GET returns an empty paper-only journal", async () => {
  const response = await fetch(baseUrl + "/api/paper/journal");
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "ok");
  assert.equal(body.mode, "paper");
  assert.deepEqual(body.trades, []);
  assert.equal(body.liveTradingAuthorized, false);
  assert.equal(body.orderRouting, "DISABLED");
  assert.equal(body.storage, "EPHEMERAL_SERVER_MIRROR");
  assert.equal(body.paperAccount.startingCapital, 10000);
  assert.equal(body.paperAccount.virtualBalance, 10000);
  assert.equal(body.paperAccount.realizedPnl, 0);
});

test("paper journal rejects a tampered checksum", async () => {
  const payload = { schema: "nilesh-paper-journal/v1", days: [], trades: [] };
  const response = await fetch(baseUrl + "/api/paper/journal", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...payload, checksum: "0".repeat(64) })
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.reason, "JOURNAL_CHECKSUM_MISMATCH");
});

test("paper journal accepts a valid checksum and returns the paper-only record", async () => {
  const payload = {
    schema: "nilesh-paper-journal/v1",
    days: ["2026-12-22"],
    trades: [{
      id: "paper-test-1", mode: "paper",
      timestamp: "2026-12-22T09:30:00.000Z",
      outcome: "OPEN", pnl: 0
    }, {
      id: "paper-test-2", mode: "paper",
      timestamp: "2026-12-22T09:35:00.000Z",
      outcome: "WIN", pnl: 125.75
    }, {
      id: "paper-test-3", mode: "paper",
      timestamp: "2026-12-22T09:40:00.000Z",
      outcome: "LOSS", pnl: -25.75
    }]
  };
  const checksum = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  const response = await fetch(baseUrl + "/api/paper/journal", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...payload, checksum })
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "saved");
  assert.equal(body.tradeCount, 3);
  assert.equal(body.paperAccount.startingCapital, 10000);
  assert.equal(body.paperAccount.realizedPnl, 100);
  assert.equal(body.paperAccount.virtualBalance, 10100);
  assert.equal(body.paperAccount.totalTrades, 3);
  assert.equal(body.paperAccount.openTrades, 1);
  assert.equal(body.paperAccount.wins, 1);
  assert.equal(body.paperAccount.losses, 1);
  assert.equal(body.liveTradingAuthorized, false);
  assert.equal(body.orderRouting, "DISABLED");
  const read = await fetch(baseUrl + "/api/paper/journal");
  const journal = await read.json();
  assert.equal(journal.trades[0].id, "paper-test-1");
  assert.equal(journal.paperAccount.virtualBalance, 10100);
  assert.equal(journal.paperAccount.closedTrades, 2);
});

test("dashboard exposes the paper controls and explicit safety locks", async () => {
  const response = await fetch(baseUrl + "/");
  const html = await response.text();
  for (const id of [
    "simpleDecision", "simpleTarget", "simpleStopLoss", "simplePnl",
    "autoEnable", "autoPause", "autoLastDecision", "autoPosition",
    "growwStatusBtn", "growwUnderlyingBtn", "growwQuoteBtn", "growwExpiryBtn", "growwChainBtn",
    "r155RunTests", "journal", "export", "exportEvents"
  ]) {
    assert.match(html, new RegExp('id="' + id + '"'), "missing dashboard control: " + id);
  }
  assert.match(html, /Live orders remain disabled/i);
  assert.match(html, /LIVE ORDERS DISABLED|LIVE ORDERS OFF|NO LIVE ORDERS/i);
  assert.match(html, /trustedFeed\s*=\s*false/);
});

test("dashboard does not embed broker credentials or enable live order routes", async () => {
  const response = await fetch(baseUrl + "/");
  const html = await response.text();
  assert.doesNotMatch(html, /GROWW_ACCESS_TOKEN\s*[:=]\s*["'][^"']+["']/);
  assert.doesNotMatch(html, /GROWW_API_SECRET\s*[:=]\s*["'][^"']+["']/);
  assert.match(html, /orderRouting\s*:\s*[\'"]DISABLED[\'"]/);
  assert.match(html, /No (?:broker )?order (?:was )?sent/i);
});


test("snapshot capability diagnostics list blockers without claiming a market snapshot", async () => {
  const response = await fetch(baseUrl + "/api/groww/snapshot-capabilities");
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "WAIT");
  assert.equal(body.underlying, "NIFTY");
  assert.equal(body.strategyEligible, false);
  assert.equal(body.orderRouting, "DISABLED");
  assert.ok(body.requiredSnapshotFields.includes("ema9"));
  assert.ok(body.blockers.some(x => x.includes("snapshot assembler")));
  assert.ok(body.blockers.some(x => x.includes("lot size")));
});

test("paper journal rejects impossible calendar dates even with a matching checksum", async () => {
  const payload = { schema: "nilesh-paper-journal/v1", days: ["2026-02-31"], trades: [] };
  const checksum = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  const response = await fetch(baseUrl + "/api/paper/journal", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...payload, checksum })
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.reason, "INVALID_JOURNAL_DAYS");
});

test("paper journal rejects boolean PnL instead of coercing it to a number", async () => {
  const payload = {
    schema: "nilesh-paper-journal/v1", days: ["2026-12-22"],
    trades: [{
      id: "paper-boolean-pnl", mode: "paper",
      timestamp: "2026-12-22T09:30:00.000Z", outcome: "OPEN", pnl: true
    }]
  };
  const checksum = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  const response = await fetch(baseUrl + "/api/paper/journal", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...payload, checksum })
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.reason, "INVALID_OR_DUPLICATE_PAPER_TRADE");
});
