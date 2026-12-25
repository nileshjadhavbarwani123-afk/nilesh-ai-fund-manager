import test from "node:test";
import assert from "node:assert/strict";
import { buildGrowwNiftySnapshot } from "../lib/groww-snapshot-service.mjs";

const now = Date.UTC(2026, 11, 23, 5, 0, 0);
const eventSeconds = Math.floor(now / 1000);
const csv = [
  "exchange,trading_symbol,groww_symbol,instrument_type,segment,underlying_symbol,expiry_date,strike_price,lot_size,tick_size,exchange_token",
  "NSE,NIFTY,NSE-NIFTY,INDEX,CASH,, ,0,1,0.05,100",
  "NSE,NIFTY26DEC25000CE,NSE-NIFTY-24Dec26-25000-CE,CE,FNO,NIFTY,2026-12-24,25000,65,0.05,12345"
].join("\n");
const candles = { candles: Array.from({ length: 25 }, (_, i) => {
  const close = 24900 + i * 2;
  return [eventSeconds - (24 - i) * 300, close - 1, close + 2, close - 2, close, 1000 + i * 10];
}) };
const adapters = {
  getUnderlyingQuote: async () => ({ last_price: 25000, last_trade_time: eventSeconds }),
  getOptionChain: async () => ({ accepted: true, selectedOption: { side: "CE", strike: 25000, exchangeSymbol: "NSE_NIFTY26DEC25000CE" } }),
  getHistoricalCandles: async () => candles,
  getOptionQuote: async () => ({ bid_price: 100, offer_price: 101, last_price: 100.5, last_trade_time: eventSeconds, volume: 10000, open_interest: 50000 }),
  getInstrumentCsv: async () => csv
};
const verified = { provider: "groww", authenticated: true, liveDataEntitled: true };

test("blocks the snapshot service unless Groww authentication and entitlement are verified", async () => {
  const result = await buildGrowwNiftySnapshot({ ...adapters, side: "CE", expiry: "2026-12-24", now });
  assert.equal(result.accepted, false);
  assert.equal(result.reason, "GROWW_PROVIDER_NOT_VERIFIED");
  assert.equal(result.orderRouting, "DISABLED");
});

test("assembles a verified NIFTY CE snapshot from normalized provider adapters", async () => {
  const result = await buildGrowwNiftySnapshot({
    ...adapters, side: "CE", expiry: "2026-12-24", now, providerVerification: verified
  });
  assert.equal(result.accepted, true);
  assert.equal(result.strategyEligible, false);
  assert.equal(result.snapshot.sourceVerified, true);
  assert.equal(result.snapshot.underlying, "NIFTY");
  assert.equal(result.snapshot.options[0].symbol, "NSE_NIFTY26DEC25000CE");
  assert.equal(result.snapshot.options[0].lotSize, 65);
  assert.equal(result.orderRouting, "DISABLED");
});

test("rejects unsupported side and stale quote data without creating a signal", async () => {
  const invalidSide = await buildGrowwNiftySnapshot({
    ...adapters, side: "BUY", expiry: "2026-12-24", now, providerVerification: verified
  });
  assert.equal(invalidSide.reason, "INVALID_OPTION_SIDE");
  const stale = await buildGrowwNiftySnapshot({
    ...adapters,
    getUnderlyingQuote: async () => ({ last_price: 25000, last_trade_time: eventSeconds - 10 }),
    side: "CE", expiry: "2026-12-24", now, providerVerification: verified
  });
  assert.equal(stale.accepted, false);
  assert.equal(stale.reason, "STALE_OR_INVALID_UNDERLYING_QUOTE");
  assert.equal(stale.orderRouting, "DISABLED");
});
