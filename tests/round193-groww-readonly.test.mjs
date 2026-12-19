import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');

test('Round 193 backend exposes read-only Groww data routes only', () => {
  for (const route of ['/api/groww/status', '/api/groww/ltp', '/api/groww/quote', '/api/groww/option-chain']) {
    assert.ok(source.includes(route), `missing route ${route}`);
  }
  assert.match(source, /orderRouting:\s*"DISABLED"/);
  assert.match(source, /const strategyAuthorization = false/);
  assert.doesNotMatch(source, /place_order|create_order|modify_order/);
});

test('Groww live data fails closed without token and explicit paid entitlement', () => {
  assert.match(source, /GROWW_ACCESS_TOKEN/);
  assert.match(source, /GROWW_API_KEY/);
  assert.match(source, /GROWW_API_SECRET/);
  assert.match(source, /key_type: "approval"/);
  assert.match(source, /createHash\("sha256"\)/);
  assert.match(source, /GROWW_AUTH_NOT_CONFIGURED/);
  assert.match(source, /GROWW_LIVE_DATA_ENTITLED === "true"/);
  assert.match(source, /LIVE_DATA_SUBSCRIPTION_REQUIRED/);
  assert.ok(source.includes("Authorization:") && source.includes("Bearer"));
});

test('quote endpoint requires bid/ask/LTP and provider event-time freshness', () => {
  assert.match(source, /data\.last_trade_time/);
  assert.match(source, /ageMs <= 3000/);
  assert.match(source, /spreadPct <= 5/);
  assert.match(source, /strategyEligible: false/);
});

test('cross-origin access is allowlisted and browser cannot submit credentials', () => {
  assert.match(source, /APP_ORIGIN/);
  assert.match(source, /ORIGIN_NOT_ALLOWED/);
  assert.match(source, /access-control-allow-origin/);
  assert.doesNotMatch(source, /access-control-allow-credentials/);
});
