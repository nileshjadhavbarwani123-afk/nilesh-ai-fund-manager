import test from "node:test";
import assert from "node:assert/strict";
import {
  createUpstoxMarketDataClient, findUpstoxQuote, normalizeUpstoxTimestamp,
  normalizeUpstoxQuote, unwrapUpstoxPayload
} from "../lib/upstox-market-data.mjs";

test("normalizes only explicit millisecond or ISO provider timestamps", () => {
  assert.equal(normalizeUpstoxTimestamp(1760000000000), 1760000000000);
  assert.equal(normalizeUpstoxTimestamp("2026-12-27T09:15:00.000Z"), Date.parse("2026-12-27T09:15:00.000Z"));
  assert.equal(normalizeUpstoxTimestamp("1760000000000"), 1760000000000);
  assert.equal(normalizeUpstoxTimestamp(1760000000), null);
  assert.equal(normalizeUpstoxTimestamp("not-a-time"), null);
});

test("finds full quotes by instrument_token when Upstox response uses exchange:symbol keys", () => {
  const key = "NSE_FO|NIFTY27JAN25250CE";
  const row = {
    instrument_token: key,
    last_price: 120,
    timestamp: "1760000000000",
    depth: { buy: [{ price: 119.9 }], sell: [{ price: 120.1 }] }
  };
  const payload = { "NSE_FO:NIFTY27JAN25250CE": row };
  assert.equal(findUpstoxQuote(payload, key), row);
  assert.equal(findUpstoxQuote({ [key]: row }, key), row);
  assert.equal(findUpstoxQuote({}, key), null);
});

test("normalizes a full quote only when price, depth and provider time are valid", () => {
  const quote = normalizeUpstoxQuote({
    last_price: 120, timestamp: "1760000000000", last_trade_time: 1759999999000,
    depth: { buy: [{ price: 119.9 }], sell: [{ price: 120.1 }] },
    volume: 1000, oi: 2500
  });
  assert.equal(quote.ltp, 120);
  assert.equal(quote.bid, 119.9);
  assert.equal(quote.ask, 120.1);
  assert.equal(quote.providerEventTime, 1760000000000);
  assert.equal(normalizeUpstoxQuote({ last_price: 120, timestamp: 1760000000 }), null);
  const alternate = normalizeUpstoxQuote({
    last_price: 121, exchange_timestamp: "1760000000000",
    depth: { buy: [{ price: 120.9 }], sell: [{ price: 121.1 }] }
  });
  assert.equal(alternate.providerEventTime, 1760000000000);
  const index = normalizeUpstoxQuote({
    last_price: 26000, last_trade_time: "1760000000000"
  }, { requireDepth: false });
  assert.equal(index.ltp, 26000);
  assert.equal(index.bid, undefined);
  assert.equal(normalizeUpstoxQuote({
    last_price: 26000, last_trade_time: "1760000000000"
  }), null);
});

test("client uses bearer token and returns option chain data", async () => {
  let seen;
  const client = createUpstoxMarketDataClient({
    token: "private-token",
    fetchImpl: async (url, init) => {
      seen = { url: String(url), auth: init.headers.Authorization };
      return { ok: true, status: 200, json: async () => ({ status: "success", data: [{ expiry: "2027-01-07" }] }) };
    }
  });
  const data = await client.getOptionChain({ expiry: "2027-01-07" });
  assert.equal(data[0].expiry, "2027-01-07");
  assert.equal(seen.auth, "Bearer private-token");
  assert.ok(seen.url.includes("/option/chain"));
  assert.equal(new URL(seen.url).searchParams.get("instrument_key"), "NSE_INDEX|Nifty 50");
});

test("client rejects missing tokens, invalid expiry and provider auth failures without leaking token", async () => {
  assert.throws(() => createUpstoxMarketDataClient({ token: "" }), /UPSTOX_TOKEN_NOT_CONFIGURED/);
  const client = createUpstoxMarketDataClient({
    token: "secret-value",
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ message: "secret-value" }) })
  });
  assert.throws(() => client.getOptionChain({ expiry: "bad" }), /UPSTOX_EXPIRY_INVALID/);
  await assert.rejects(client.getOptionChain({ expiry: "2027-01-07" }), error => {
    assert.equal(error.message, "UPSTOX_AUTH_OR_PERMISSION_FAILED");
    assert.equal(error.message.includes("secret-value"), false);
    return true;
  });
});

test("requests current-session five-minute candles from the Upstox V3 intraday endpoint", async () => {
  let requestedUrl = "";
  const client = createUpstoxMarketDataClient({
    token: "private-token",
    fetchImpl: async url => {
      requestedUrl = String(url);
      return { ok: true, status: 200, json: async () => ({ status: "success", data: { candles: [] } }) };
    }
  });
  await client.getIntradayCandles({ instrumentKey: "NSE_INDEX|Nifty 50" });
  assert.match(requestedUrl, /\/v3\/historical-candle\/intraday\/NSE_INDEX%7CNifty%2050\/minutes\/5$/);
});

test("payload unwrap rejects unsuccessful or malformed provider responses", () => {
  assert.deepEqual(unwrapUpstoxPayload({ status: "success", data: { ok: true } }), { ok: true });
  assert.throws(() => unwrapUpstoxPayload({ status: "error", data: {} }), /UPSTOX_PROVIDER_REJECTED/);
  assert.throws(() => unwrapUpstoxPayload({ status: "success" }), /UPSTOX_DATA_MISSING/);
});
