import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const marker = 'This app serves its dashboard and API from the same Render service.';
const start = html.indexOf(marker);
const end = html.indexOf('</script>', start);
const growwUi = start >= 0 && end >= 0 ? html.slice(start, end) : '';

test('Groww dashboard calls the deployed backend using its actual POST contract', () => {
  assert.ok(growwUi, 'updated Groww dashboard handler must exist');
  assert.match(growwUi, /api\('\/api\/groww\/status'\)/);
  assert.match(growwUi, /api\('\/api\/groww\/quote',\{method:'POST',body:JSON\.stringify\(\{exchangeSymbol:symbol\}\)\}\)/);
  assert.ok(growwUi.includes("body:JSON.stringify({expiry,side})"), 'option-chain request must include the selected CE/PE side');
  assert.doesNotMatch(growwUi, /\/api\/session\//);
  assert.doesNotMatch(growwUi, /\/api\/groww\/auth\/refresh/);
});

test('backend contract remains read-only and fails closed without entitlement', () => {
  assert.match(server, /pathname === "\/api\/groww\/status"/);
  assert.match(server, /pathname === "\/api\/groww\/quote"/);
  assert.match(server, /pathname === "\/api\/groww\/option-chain"/);
  assert.match(server, /LIVE_DATA_SUBSCRIPTION_REQUIRED/);
  assert.match(server, /GROWW_SUBSCRIPTION_OR_PERMISSION_REQUIRED/);
  assert.match(server, /response\.status === 403/);
  assert.match(server, /strategyAuthorization = false/);
  assert.match(server, /liveOrders: "DISABLED"/);
});

test('npm test executes the regression suite', () => {
  assert.equal(pkg.scripts.test, 'node --test tests/*.test.mjs');
});

test('Round 195 chooses the nearest available ATM contract only from provider option-chain symbols', () => {
  assert.match(server, /body\.side === "CE" \|\| body\.side === "PE"/);
  assert.match(server, /NEAREST_AVAILABLE_ATM_STRIKE/);
  assert.match(server, /trading_symbol/);
  assert.match(server, /PROVIDER_RETURNED_INVALID_OPTION_SYMBOL/);
  assert.match(html, /id="growwOptionSide"/);
  assert.match(html, /selectedOption\?\.exchangeSymbol/);
});

test('Round 195 expiry validation accepts ISO dates and rejects malformed format', () => {
  assert.ok(server.includes('!/^\\d{4}-\\d{2}-\\d{2}$/.test(body.expiry)'), 'expiry must validate YYYY-MM-DD format');
  assert.ok(server.includes('reason: "INVALID_EXPIRY"'), 'invalid expiry must be rejected');
});

 
test("Round 196 expiry discovery uses documented historical NIFTY expiries and remains read-only", () => {
  assert.match(server, /pathname === "\/api\/groww\/expiries"/);
  assert.match(server, /\/v1\/historical\/expiries/);
  assert.match(server, /underlying_symbol: "NIFTY"/);
  assert.match(server, /defaultExpiry: expiries\[0\] \|\| null/);
  assert.match(server, /strategyEligible: false/);
  assert.match(html, /id="growwExpiryBtn"/);
  assert.match(growwUi, /if\(expiryBtn\)expiryBtn\.disabled=false/, 'expiry discovery button must be enabled with the other authenticated read-only controls');
  assert.match(html, /api\('\/api\/groww\/expiries'/);
});


test("Round 197 exposes a safe subscription/permission error for Groww HTTP 403 without leaking provider details", () => {
  assert.match(server, /GROWW_SUBSCRIPTION_OR_PERMISSION_REQUIRED/);
  assert.match(server, /error\.status = 403/);
  assert.match(server, /safeReasons = new Set\(\[.*GROWW_SUBSCRIPTION_OR_PERMISSION_REQUIRED/s);\n  assert.match(server, /safeReasons\.has\(error\.message\)/);
  assert.doesNotMatch(server, /JSON\.stringify\(payload\)/);
});
