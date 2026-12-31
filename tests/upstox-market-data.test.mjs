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

test("combines historical and current-session five-minute candles without duplicate timestamps", async () => {
  const requestedUrls = [];
  const client = createUpstoxMarketDataClient({
    token: "private-token",
    fetchImpl: async url => {
      const value = String(url);
      requestedUrls.push(value);
      const historical = value.includes("/minutes/5/2026-12-31/2026-12-24");
      const candles = historical
        ? [["2026-12-30T09:15:00+05:30",1,2,1,2,100,0],["2026-12-31T09:15:00+05:30",2,3,2,3,100,0]]
        : [["2026-12-31T09:15:00+05:30",2,4,2,4,150,0],["2026-12-31T09:20:00+05:30",4,5,4,5,150,0]];
      return { ok: true, status: 200, json: async () => ({ status: "success", data: { candles } }) };
    }
  });
  const result = await client.getIntradayCandles({
    instrumentKey: "NSE_INDEX|Nifty 50",
    toDate: "2026-12-31",
    fromDate: "2026-12-24"
  });
  assert.equal(requestedUrls.length, 2);
  assert.ok(requestedUrls.some(url => url.includes("/v3/historical-candle/NSE_INDEX%7CNifty%2050/minutes/5/2026-12-31/2026-12-24")));
  assert.ok(requestedUrls.some(url => url.includes("/v3/historical-candle/intraday/NSE_INDEX%7CNifty%2050/minutes/5")));
  assert.equal(result.candles.length, 3);
  assert.equal(result.candles[1][4], 4, "current-session candle replaces historical overlap");
  assert.equal(result.candles[2][4], 5);
});
test("payload unwrap rejects unsuccessful or malformed provider responses", () => {
  assert.deepEqual(unwrapUpstoxPayload({ status: "success", data: { ok: true } }), { ok: true });
  assert.throws(() => unwrapUpstoxPayload({ status: "error", data: {} }), /UPSTOX_PROVIDER_REJECTED/);
  assert.throws(() => unwrapUpstoxPayload({ status: "success" }), /UPSTOX_DATA_MISSING/);
});

test("requests custom V3 candle intervals and merges historical with intraday data", async () => {
  const urls = [];
  const client = createUpstoxMarketDataClient({
    token: "private-token",
    fetchImpl: async url => {
      urls.push(String(url));
      const candles = [[
        "2026-12-31T09:55:00+05:30", 26000, 26010, 25995, 26005, 1200, 0
      ]];
      return { ok: true, status: 200, json: async () => ({ status: "success", data: { candles } }) };
    }
  });
  const result = await client.getIntradayCandles({
    instrumentKey: "NSE_INDEX|Nifty 50", toDate: "2026-12-31",
    fromDate: "2026-12-24", unit: "minutes", interval: 10
  });
  assert.equal(result.candles.length, 1);
  assert.ok(urls.some(url => url.includes("/minutes/10/2026-12-31/2026-12-24")));
  assert.ok(urls.some(url => url.includes("/intraday/NSE_INDEX%7CNifty%2050/minutes/10")));
});

test("requests native weekly history without an intraday endpoint for long chart ranges", async () => {
  const urls = [];
  const client = createUpstoxMarketDataClient({
    token: "private-token",
    fetchImpl: async url => {
      urls.push(String(url));
      return { ok: true, status: 200, json: async () => ({ status: "success", data: {
        candles: [["2026-12-28T00:00:00+05:30",26000,26100,25900,26050,10000,0]]
      } }) };
    }
  });
  await client.getIntradayCandles({
    instrumentKey: "NSE_INDEX|Nifty 50", toDate: "2026-12-31",
    fromDate: "2021-12-31", unit: "weeks", interval: 1, includeIntraday: false
  });
  assert.equal(urls.length, 1);
  assert.ok(urls[0].includes("/weeks/1/2026-12-31/2021-12-31"));
  assert.equal(urls.some(url => url.includes("/intraday/")), false);
});

test("rejects unsupported candle unit and interval combinations", async () => {
  const client = createUpstoxMarketDataClient({ token: "private-token", fetchImpl: async () => {
    throw new Error("fetch must not run for invalid candle arguments");
  }});
  await assert.rejects(client.getIntradayCandles({ unit: "weeks", interval: 2 }), /UPSTOX_CANDLE_REQUEST_INVALID/);
  await assert.rejects(client.getIntradayCandles({ unit: "minutes", interval: 301 }), /UPSTOX_CANDLE_REQUEST_INVALID/);
});
