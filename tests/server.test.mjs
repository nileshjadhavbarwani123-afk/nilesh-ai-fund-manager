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
  assert.equal(body.release, "Round 220");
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

test("forwarded HTTPS same-origin is accepted", async () => {
  const forwardedOrigin = "https://" + new URL(baseUrl).host;
  const response = await fetch(baseUrl + "/api/groww/status", {
    headers: {
      origin: forwardedOrigin,
      "x-forwarded-proto": "https"
    }
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "WAIT");
  assert.equal(body.orderRouting, "DISABLED");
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

test("public paper journal sync is disabled until authenticated per-user storage exists", async () => {
  for (const method of ["GET", "POST"]) {
    const response = await fetch(baseUrl + "/api/paper/journal", {
      method,
      headers: method === "POST" ? { "content-type": "application/json" } : {},
      body: method === "POST" ? JSON.stringify({}) : undefined
    });
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.status, "WAIT");
    assert.equal(body.reason, "PAPER_SYNC_DISABLED_AUTH_REQUIRED");
    assert.equal(body.storage, "BROWSER_LOCAL_ONLY");
    assert.equal(body.liveTradingAuthorized, false);
    assert.equal(body.orderRouting, "DISABLED");
    assert.doesNotMatch(JSON.stringify(body), /trades|days|virtualBalance/);
  }
});

test("AI auto position management blocks exits when bid-ask spread exceeds one percent", async () => {
  const response = await fetch(baseUrl + "/");
  const html = await response.text();
  assert.match(html, /exitSpreadPct>0\.01/);
  assert.match(html, /EXIT_SPREAD_TOO_WIDE/);
  assert.match(html, /Position remains OPEN; no simulated fill recorded/);
});

test("dashboard exposes the paper controls and explicit safety locks", async () => {
  const response = await fetch(baseUrl + "/");
  const html = await response.text();
  for (const id of [
    "simpleDecision", "simpleTarget", "simpleStopLoss", "simplePnl",
    "autoEnable", "autoPause", "autoLastDecision", "autoPosition",
    "growwUnderlyingBtn", "growwQuoteBtn", "growwExpiryBtn", "growwChainBtn",
    "r155RunTests", "journal", "export", "exportEvents"
  ]) {
    assert.match(html, new RegExp('id="' + id + '"'), "missing dashboard control: " + id);
  }
  assert.match(html, /Live orders remain disabled/i);
  assert.match(html, /LIVE ORDERS DISABLED|LIVE ORDERS OFF|NO LIVE ORDERS/i);
  assert.match(html, /trustedFeed\s*=\s*false/);
  assert.match(html, /Credentials are configured only in Render Environment/);
  assert.doesNotMatch(html, /id="growwStatusBtn"/);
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
  assert.equal(body.snapshotAssembler, "IMPLEMENTED_READ_ONLY");
  assert.ok(body.blockers.some(x => x.includes("Groww authentication")));
  assert.ok(body.blockers.some(x => x.includes("Strategy authorization")));
  assert.ok(body.blockers.some(x => x.includes("instrument-reference validation")));
  assert.equal(body.paperEngineIntegration, "CONNECTED_REVIEW_ONLY");
  assert.equal(body.paperSnapshotEndpoint, "/api/groww/nifty-paper-snapshot");
  assert.equal(body.paperOptionCoverage.currentGrowwSnapshot, "COMBINED_VERIFIED_3_CE_3_PE");
  assert.equal(body.paperOptionCoverage.requiredByBrowserPaperEngine.totalMinimum, 6);
  assert.ok(body.blockers.some(x => x.includes("Strategy authorization remains disabled")));
});


test("approval controls and synthetic demo check are wired as paper-only actions", async () => {
  const response = await fetch(baseUrl + "/");
  const html = await response.text();
  for (const id of ["qtApprove", "qtReject", "qtDemoCheck", "qtDemoStatus", "qtApprovalCard"]) {
    assert.match(html, new RegExp('id="' + id + '"'), "missing approval/demo control: " + id);
  }
  assert.match(html, /addEventListener\('click',approvePendingAutoPaper\)/);
  assert.match(html, /Proposal rejected by user\. No paper entry made\./);
  assert.match(html, /api\/demo\/snapshot\?direction=BULLISH/);
  assert.match(html, /Synthetic data is unverified; no paper trade or broker order was created\./);
  assert.match(html, /decision remains WAIT/i);
});


test("synthetic demo endpoint stays WAIT for bullish, bearish and sideways scenarios", async () => {
  for (const direction of ["BULLISH", "BEARISH", "SIDEWAYS"]) {
    const response = await fetch(baseUrl + "/api/demo/snapshot?direction=" + direction);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.status, "DEMO_ONLY");
    assert.equal(body.decision, "WAIT");
    assert.equal(body.sourceVerified, false);
    assert.equal(body.strategyEligible, false);
    assert.equal(body.orderRouting, "DISABLED");
    assert.equal(body.snapshot.sourceVerified, false);
    assert.equal(body.snapshot.strategyEligible, false);
    assert.equal(body.snapshot.orderRouting, "DISABLED");
    assert.equal(body.dataSource, "SYNTHETIC_DEMO");
  }
});

test("invalid synthetic demo direction fails closed without a signal", async () => {
  const response = await fetch(baseUrl + "/api/demo/snapshot?direction=BUY");
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.status, "WAIT");
  assert.equal(body.reason, "DEMO_INPUT_INVALID");
  assert.equal(body.sourceVerified, false);
  assert.equal(body.strategyEligible, false);
  assert.equal(body.orderRouting, "DISABLED");
});


test("NIFTY snapshot endpoint fails closed without confirmed live-data entitlement", async () => {
  const response = await fetch(baseUrl + "/api/groww/nifty-snapshot", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ side: "CE", expiry: "2026-12-31" })
  });
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.equal(body.error, "LIVE_DATA_SUBSCRIPTION_REQUIRED");
  assert.equal(body.orderRouting, "DISABLED");
});

test("dashboard connects the Groww NIFTY snapshot to the AI decision endpoint without enabling orders", async () => {
  const response = await fetch(baseUrl + "/");
  const html = await response.text();
  assert.ok(html.includes('id="growwDecisionBtn"'));
  assert.ok(html.includes("api('/api/groww/nifty-paper-snapshot'"));
  assert.ok(html.includes("window.ingestNileshSnapshot(d.snapshot)"));
  assert.ok(html.includes("approvalRequired:true"));
  assert.ok(html.includes("orderRouting:'DISABLED'"));
});

test("combined NIFTY paper snapshot endpoint remains blocked without live-data entitlement", async () => {
  const response = await fetch(baseUrl + "/api/groww/nifty-paper-snapshot", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ side: "CE", expiry: "2026-12-31" })
  });
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.equal(body.error, "LIVE_DATA_SUBSCRIPTION_REQUIRED");
  assert.equal(body.orderRouting, "DISABLED");
});

test("dashboard passes only a verified six-contract snapshot into the paper engine after a click", async () => {
  const response = await fetch(baseUrl + "/");
  const html = await response.text();
  assert.ok(html.includes("api('/api/groww/nifty-paper-snapshot'"));
  assert.ok(html.includes("window.ingestNileshSnapshot(d.snapshot)"));
  assert.ok(html.includes("approvalRequired:true"));
  assert.ok(html.includes("No paper trade or broker order"));
});

test("NIFTY candle endpoint rejects unsupported intervals and ranges before provider auth", async () => {
  const response = await fetch(baseUrl + "/api/upstox/nifty-candles", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ interval: 301, range: "1W" })
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.reason, "UPSTOX_CANDLE_REQUEST_INVALID");
  assert.equal(body.orderRouting, "DISABLED");
});
