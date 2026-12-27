import test from "node:test";
import assert from "node:assert/strict";
import { buildUpstoxNiftySnapshot } from "../lib/upstox-snapshot-service.mjs";

test("builds a verified read-only NIFTY snapshot from mocked Upstox quotes and candles", async () => {
  const nowMs = Date.parse("2026-12-27T10:00:00+05:30");
  const expiry = "2026-12-31";
  const candleRows = Array.from({ length: 24 }, (_, i) => {
    const close = 26000 + i * 2;
    const time = new Date(nowMs - (24 - i) * 5 * 60_000).toISOString();
    return [time, close - 1, close + 2, close - 2, close, 1000, 0];
  });
  const client = {
    async getOptionContracts() {
      return [
        { exchange: "NSE", segment: "NSE_FO", underlying_symbol: "NIFTY", instrument_type: "CE",
          instrument_key: "NSE_FO|12345", expiry, strike_price: 26000, lot_size: 65, tick_size: 0.05,
          trading_symbol: "NIFTY 26000 CE 31 DEC 26" },
        { exchange: "NSE", segment: "NSE_FO", underlying_symbol: "NIFTY", instrument_type: "PE",
          instrument_key: "NSE_FO|12346", expiry, strike_price: 26000, lot_size: 65, tick_size: 0.05,
          trading_symbol: "NIFTY 26000 PE 31 DEC 26" }
      ];
    },
    async getOptionChain() {
      return [{ expiry, underlying_spot_price: 26010, strike_price: 26000,
        call_options: { instrument_key: "NSE_FO|12345" },
        put_options: { instrument_key: "NSE_FO|12346" } }];
    },
    async getFullQuotes() {
      const timestamp = new Date(nowMs - 500).toISOString();
      return {
        "NSE_INDEX:Nifty 50": { instrument_token: "NSE_INDEX|Nifty 50", timestamp, last_price: 26010 },
        "NSE_FO:NIFTY 26000 CE": { instrument_token: "NSE_FO|12345", timestamp, last_price: 120,
          depth: { buy: [{ price: 119.9 }], sell: [{ price: 120.1 }] }, volume: 5000, oi: 100000 }
      };
    },
    async getIntradayCandles() { return { candles: candleRows }; }
  };
  const result = await buildUpstoxNiftySnapshot({ client, side: "CE", expiry, nowMs });
  assert.equal(result.accepted, true, result.reason);
  assert.equal(result.snapshot.sourceVerified, true);
  assert.equal(result.snapshot.options[0].side, "CE");
  assert.equal(result.strategyEligible, false);
  assert.equal(result.orderRouting, "DISABLED");
});

test("rejects an Upstox snapshot when a fresh timestamped option quote is missing", async () => {
  const nowMs = Date.parse("2026-12-27T10:00:00+05:30");
  const client = {
    async getOptionContracts() { return []; },
    async getOptionChain() { return []; },
    async getFullQuotes() { return {}; },
    async getIntradayCandles() { return { candles: [] }; }
  };
  const result = await buildUpstoxNiftySnapshot({ client, side: "CE", nowMs });
  assert.equal(result.accepted, false);
  assert.equal(result.strategyEligible, false);
  assert.equal(result.orderRouting, "DISABLED");
});
