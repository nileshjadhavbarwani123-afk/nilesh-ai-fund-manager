import test from "node:test";
import assert from "node:assert/strict";
import { assembleNiftySnapshot } from "../lib/nifty-snapshot.mjs";

const now = 1_800_000_000_000;
const candles = Array.from({ length: 30 }, (_, i) => ({
  timestamp: now - (30 - i) * 60_000,
  open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1000 + i
}));
const valid = () => assembleNiftySnapshot({
  now,
  underlyingQuote: { ltp: 125, providerEventTime: now - 1000 },
  candles,
  optionContract: { exchangeSymbol: "NSE_NIFTY2612425000CE", side: "CE", strike: 25000, lotSize: 65, tickSize: 0.05 },
  optionQuote: { bid: 100, ask: 101, lastPrice: 100.5, providerEventTime: now - 500, volume: 5000, openInterest: 100000 }
});

test("assembles a fresh NIFTY snapshot and calculates indicators from candles", () => {
  const result = valid();
  assert.equal(result.accepted, true);
  assert.equal(result.snapshot.type, "market_snapshot");
  assert.equal(result.snapshot.sourceVerified, false);
  assert.equal(result.strategyEligible, false);
  assert.equal(result.snapshot.source, "unverified_normalized_input");
  assert.equal(result.snapshot.underlying, "NIFTY");
  assert.ok(result.snapshot.ema9 > result.snapshot.ema21);
  assert.ok(result.snapshot.vwap > 0);
  assert.ok(result.snapshot.rsi > 0 && result.snapshot.rsi <= 100);
  assert.equal(result.orderRouting, "DISABLED");
});

test("rejects stale underlying and option provider timestamps", () => {
  const staleUnderlying = assembleNiftySnapshot({
    now, underlyingQuote: { ltp: 125, providerEventTime: now - 6000 }, candles,
    optionContract: { exchangeSymbol: "NSE_NIFTY2612425000CE", side: "CE", strike: 25000, lotSize: 65, tickSize: .05 },
    optionQuote: { bid: 100, ask: 101, lastPrice: 100.5, providerEventTime: now - 500 }
  });
  assert.equal(staleUnderlying.reason, "STALE_OR_INVALID_UNDERLYING_QUOTE");
  const staleOption = valid();
  assert.equal(staleOption.accepted, true);
  const bad = assembleNiftySnapshot({
    now, underlyingQuote: { ltp: 125, providerEventTime: now - 1000 }, candles,
    optionContract: { exchangeSymbol: "NSE_NIFTY2612425000CE", side: "CE", strike: 25000, lotSize: 65, tickSize: .05 },
    optionQuote: { bid: 100, ask: 101, lastPrice: 100.5, providerEventTime: now - 4000 }
  });
  assert.equal(bad.reason, "STALE_OR_INVALID_OPTION_QUOTE");
});

test("rejects missing candle history, invalid contract reference and wide spreads", () => {
  const base = {
    now, underlyingQuote: { ltp: 125, providerEventTime: now - 1000 }, candles,
    optionContract: { exchangeSymbol: "NSE_NIFTY2612425000CE", side: "CE", strike: 25000, lotSize: 65, tickSize: .05 },
    optionQuote: { bid: 90, ask: 110, lastPrice: 100, providerEventTime: now - 500 }
  };
  assert.equal(assembleNiftySnapshot({ ...base, candles: [] }).reason, "INSUFFICIENT_HISTORICAL_CANDLES");
  assert.equal(assembleNiftySnapshot({ ...base, optionContract: { ...base.optionContract, lotSize: 0 } }).reason, "INVALID_NIFTY_CONTRACT_REFERENCE");
  assert.equal(assembleNiftySnapshot(base).reason, "OPTION_SPREAD_TOO_WIDE");
});

test("never enables live broker routing", () => {
  const result = valid();
  assert.equal(result.orderRouting, "DISABLED");
  assert.equal(result.snapshot.orderRouting, "DISABLED");
});


test("rejects contract side mismatches and missing or invalid strike references", () => {
  const base = {
    now, underlyingQuote: { ltp: 125, providerEventTime: now - 1000 }, candles,
    optionContract: { exchangeSymbol: "NSE_NIFTY2612425000CE", side: "CE", strike: 25000, lotSize: 65, tickSize: .05 },
    optionQuote: { bid: 100, ask: 101, lastPrice: 100.5, providerEventTime: now - 500 }
  };
  assert.equal(assembleNiftySnapshot({ ...base, optionContract: { ...base.optionContract, side: "PE" } }).reason, "INVALID_NIFTY_CONTRACT_REFERENCE");
  assert.equal(assembleNiftySnapshot({ ...base, optionContract: { ...base.optionContract, strike: NaN } }).reason, "INVALID_NIFTY_CONTRACT_REFERENCE");
  assert.equal(assembleNiftySnapshot({ ...base, optionContract: { ...base.optionContract, strike: 0 } }).reason, "INVALID_NIFTY_CONTRACT_REFERENCE");
});

test("rejects negative or non-finite option volume and open interest", () => {
  const base = {
    now, underlyingQuote: { ltp: 125, providerEventTime: now - 1000 }, candles,
    optionContract: { exchangeSymbol: "NSE_NIFTY2612425000CE", side: "CE", strike: 25000, lotSize: 65, tickSize: .05 },
    optionQuote: { bid: 100, ask: 101, lastPrice: 100.5, providerEventTime: now - 500, volume: 10, openInterest: 20 }
  };
  assert.equal(assembleNiftySnapshot({ ...base, optionQuote: { ...base.optionQuote, volume: -1 } }).reason, "STALE_OR_INVALID_OPTION_QUOTE");
  assert.equal(assembleNiftySnapshot({ ...base, optionQuote: { ...base.optionQuote, openInterest: Infinity } }).reason, "STALE_OR_INVALID_OPTION_QUOTE");
});


test("only authenticated Groww data with confirmed live entitlement becomes strategy eligible", () => {
  const base = {
    now, underlyingQuote: { ltp: 125, providerEventTime: now - 1000 }, candles,
    optionContract: { exchangeSymbol: "NSE_NIFTY2612425000CE", side: "CE", strike: 25000, lotSize: 65, tickSize: .05 },
    optionQuote: { bid: 100, ask: 101, lastPrice: 100.5, providerEventTime: now - 500 }
  };
  const noEntitlement = assembleNiftySnapshot({ ...base, providerVerification: { provider: "groww", authenticated: true, liveDataEntitled: false } });
  assert.equal(noEntitlement.accepted, true);
  assert.equal(noEntitlement.strategyEligible, false);
  assert.equal(noEntitlement.snapshot.sourceVerified, false);
  const verified = assembleNiftySnapshot({ ...base, providerVerification: { provider: "groww", authenticated: true, liveDataEntitled: true } });
  assert.equal(verified.accepted, true);
  assert.equal(verified.strategyEligible, false);
  assert.equal(verified.snapshot.sourceVerified, true);
  assert.equal(verified.strategyEligible, false);
  assert.equal(verified.snapshot.source, "groww_provider_adapter");
});
