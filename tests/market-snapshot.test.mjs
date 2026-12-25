import test from "node:test";
import assert from "node:assert/strict";
import { buildNiftySnapshot } from "../lib/market-snapshot.mjs";
import { buildDemoMarketInput } from "../lib/demo-market-data.mjs";

const nowMs = 1_800_000_000_000;
const input = () => buildDemoMarketInput({ nowMs, direction: "BULLISH" });

test("valid normalized market input produces indicators but never authorizes strategy", () => {
  const result = buildNiftySnapshot(input(), { nowMs });
  assert.equal(result.accepted, true);
  assert.equal(result.status, "READY");
  assert.equal(result.sourceVerified, false);
  assert.equal(result.strategyEligible, false);
  assert.equal(result.orderRouting, "DISABLED");
  assert.ok(Number.isFinite(result.indicators.ema9));
  assert.ok(Number.isFinite(result.indicators.ema21));
  assert.ok(Number.isFinite(result.indicators.vwap));
  assert.ok(Number.isFinite(result.indicators.rsi));
  assert.ok(Number.isFinite(result.indicators.momentum));
});

test("stale and materially future quotes fail closed", () => {
  for (const delta of [-5001, 1001]) {
    const data = input();
    data.optionQuote.last_trade_time = nowMs + delta;
    const result = buildNiftySnapshot(data, { nowMs });
    assert.equal(result.accepted, false);
    assert.equal(result.status, "WAIT");
    assert.equal(result.reason, "QUOTE_STALE_OR_FUTURE");
    assert.equal(result.orderRouting, "DISABLED");
  }
});

test("crossed and excessively wide option markets fail closed", () => {
  const crossed = input();
  crossed.optionQuote.bid = 101;
  crossed.optionQuote.ask = 100;
  assert.equal(buildNiftySnapshot(crossed, { nowMs }).reason, "OPTION_BID_ASK_CROSSED");

  const wide = input();
  wide.optionQuote.bid = 90;
  wide.optionQuote.ask = 110;
  assert.equal(buildNiftySnapshot(wide, { nowMs }).reason, "OPTION_SPREAD_TOO_WIDE");
});

test("option symbol and contract reference must match", () => {
  const mismatch = input();
  mismatch.contract.symbol = "NSE_NIFTY2027012825000PE";
  assert.equal(buildNiftySnapshot(mismatch, { nowMs }).reason, "OPTION_CONTRACT_MISMATCH");

  const invalidLot = input();
  invalidLot.contract.lotSize = 0;
  assert.equal(buildNiftySnapshot(invalidLot, { nowMs }).reason, "CONTRACT_REFERENCE_INVALID");
});

test("candle history must be sufficient, valid, and strictly ordered", () => {
  const short = input();
  short.candles = short.candles.slice(0, 21);
  assert.equal(buildNiftySnapshot(short, { nowMs }).reason, "CANDLE_HISTORY_INVALID");

  const unordered = input();
  unordered.candles[5].timestamp = unordered.candles[4].timestamp;
  assert.equal(buildNiftySnapshot(unordered, { nowMs }).reason, "CANDLE_ORDER_INVALID");

  const malformed = input();
  malformed.candles[10].high = malformed.candles[10].low - 1;
  assert.equal(buildNiftySnapshot(malformed, { nowMs }).reason, "CANDLE_HISTORY_INVALID");
});

test("future candle timestamps and invalid validation configuration fail closed", () => {
  const futureCandle = input();
  futureCandle.candles.at(-1).timestamp = nowMs + 1001;
  assert.equal(buildNiftySnapshot(futureCandle, { nowMs }).reason, "CANDLE_TIMESTAMP_IN_FUTURE");
  assert.equal(buildNiftySnapshot(input(), { nowMs, maxAgeMs: 0 }).reason, "SNAPSHOT_VALIDATION_CONFIG_INVALID");
});

test("missing provider data and invalid quote fields return WAIT", () => {
  assert.equal(buildNiftySnapshot(null, { nowMs }).reason, "INPUT_MISSING");
  assert.equal(buildNiftySnapshot({ candles: [] }, { nowMs }).reason, "PROVIDER_DATA_MISSING");

  const invalid = input();
  invalid.underlyingQuote.ltp = 0;
  const result = buildNiftySnapshot(invalid, { nowMs });
  assert.equal(result.status, "WAIT");
  assert.equal(result.reason, "QUOTE_FIELDS_INVALID");
  assert.equal(result.orderRouting, "DISABLED");
});
