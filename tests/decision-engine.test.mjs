import test from "node:test";
import assert from "node:assert/strict";
import { evaluateNiftyDecision } from "../lib/decision-engine.mjs";

const nowMs = 1_800_000_000_000;

function trustedSnapshot({
  side = "CE",
  underlyingLtp = 25010,
  ema9 = 25008,
  ema21 = 25002,
  vwap = 25000,
  rsi = 62,
  momentum = 4,
  lastPrice = 100,
  bid = 99.5,
  ask = 100.5,
  tsInMillis = nowMs,
  sourceVerified = true,
  strategyEligible = true
} = {}) {
  const expiry = "20270128";
  return {
    accepted: true,
    sourceVerified,
    strategyEligible,
    tsInMillis,
    underlyingLtp,
    indicators: { ema9, ema21, vwap, rsi, momentum },
    option: {
      type: side,
      symbol: `NSE_NIFTY${expiry}25000${side}`,
      bid, ask, lastPrice
    }
  };
}

test("trusted, aligned bullish snapshot may return a paper-only BUY CE suggestion", () => {
  const result = evaluateNiftyDecision(trustedSnapshot(), { nowMs });
  assert.equal(result.decision, "BUY CE");
  assert.equal(result.orderRouting, "DISABLED");
  assert.equal(result.strategyEligible, true);
});

test("trusted, aligned bearish snapshot may return a paper-only BUY PE suggestion", () => {
  const result = evaluateNiftyDecision(trustedSnapshot({
    side: "PE",
    underlyingLtp: 24990,
    ema9: 24992,
    ema21: 24998,
    vwap: 25000,
    rsi: 40,
    momentum: -4
  }), { nowMs });
  assert.equal(result.decision, "BUY PE");
  assert.equal(result.orderRouting, "DISABLED");
});

test("unverified source always returns WAIT", () => {
  const result = evaluateNiftyDecision(trustedSnapshot({ sourceVerified: false }), { nowMs });
  assert.deepEqual([result.decision, result.reason], ["WAIT", "MARKET_SOURCE_NOT_VERIFIED"]);
});

test("strategy authorization is independently required", () => {
  const result = evaluateNiftyDecision(trustedSnapshot({ strategyEligible: false }), { nowMs });
  assert.deepEqual([result.decision, result.reason], ["WAIT", "STRATEGY_NOT_AUTHORIZED"]);
});

test("stale and future snapshots are rejected", () => {
  for (const tsInMillis of [nowMs - 5001, nowMs + 1001]) {
    assert.equal(evaluateNiftyDecision(trustedSnapshot({ tsInMillis }), { nowMs }).decision, "WAIT");
  }
});

test("mixed indicators and mismatched option side return WAIT", () => {
  const mixed = evaluateNiftyDecision(trustedSnapshot({ rsi: 49 }), { nowMs });
  const wrongSide = evaluateNiftyDecision(trustedSnapshot({ side: "PE" }), { nowMs });
  assert.equal(mixed.decision, "WAIT");
  assert.equal(wrongSide.decision, "WAIT");
});

test("wide or crossed option quotes return WAIT", () => {
  const wide = evaluateNiftyDecision(trustedSnapshot({ bid: 90, ask: 110 }), { nowMs });
  const crossed = evaluateNiftyDecision(trustedSnapshot({ bid: 101, ask: 100 }), { nowMs });
  assert.equal(wide.decision, "WAIT");
  assert.equal(crossed.decision, "WAIT");
});

test("daily loss lock blocks entries and only exits an open position on a fresh verified quote", () => {
  const entry = evaluateNiftyDecision(trustedSnapshot(), { nowMs, dailyPnl: -500, dailyLossLimit: 500 });
  const position = {
    symbol: "NSE_NIFTY2027012825000CE",
    entryPremium: 100,
    targetPremium: 120,
    stopLossPremium: 90
  };
  const exit = evaluateNiftyDecision(trustedSnapshot(), {
    nowMs, dailyPnl: -500, dailyLossLimit: 500, position
  });
  const stale = evaluateNiftyDecision(trustedSnapshot({ tsInMillis: nowMs - 5001 }), {
    nowMs, dailyPnl: -500, dailyLossLimit: 500, position
  });
  const unverified = evaluateNiftyDecision(trustedSnapshot({ sourceVerified: false }), {
    nowMs, dailyPnl: -500, dailyLossLimit: 500, position
  });
  assert.deepEqual([entry.decision, entry.reason], ["WAIT", "DAILY_LOSS_LIMIT_REACHED"]);
  assert.deepEqual([exit.decision, exit.reason], ["EXIT", "DAILY_LOSS_LIMIT_REACHED"]);
  assert.deepEqual([stale.decision, stale.reason], ["WAIT", "SNAPSHOT_STALE_OR_FUTURE"]);
  assert.deepEqual([unverified.decision, unverified.reason], ["WAIT", "MARKET_SOURCE_NOT_VERIFIED"]);
  assert.equal(exit.orderRouting, "DISABLED");
});

test("verified open position exits only at target or stop-loss", () => {
  const position = {
    symbol: "NSE_NIFTY2027012825000CE",
    entryPremium: 100,
    targetPremium: 120,
    stopLossPremium: 90
  };
  const target = evaluateNiftyDecision(trustedSnapshot({ lastPrice: 120 }), { nowMs, position });
  const stop = evaluateNiftyDecision(trustedSnapshot({ lastPrice: 90 }), { nowMs, position });
  const hold = evaluateNiftyDecision(trustedSnapshot({ lastPrice: 105 }), { nowMs, position });
  assert.deepEqual([target.decision, target.reason], ["EXIT", "TARGET_REACHED"]);
  assert.deepEqual([stop.decision, stop.reason], ["EXIT", "STOP_LOSS_REACHED"]);
  assert.equal(hold.decision, "WAIT");
  assert.equal(target.orderRouting, "DISABLED");
  assert.equal(stop.orderRouting, "DISABLED");
});

test("malformed positions cannot trigger EXIT, even when the daily loss lock is active", () => {
  const malformed = [
    {},
    { symbol: "NSE_NIFTY2027012825000CE", entryPremium: 100, targetPremium: 90, stopLossPremium: 110 },
    { symbol: "NSE_NIFTY2027012825000CE", entryPremium: 0, targetPremium: 120, stopLossPremium: 90 },
    { symbol: "NSE_NIFTY2027012825000CE", entryPremium: 100, targetPremium: 120, stopLossPremium: 90, lastPrice: 1 }
  ];
  for (const position of malformed) {
    const result = evaluateNiftyDecision(trustedSnapshot({ lastPrice: 150 }), {
      nowMs, dailyPnl: -500, dailyLossLimit: 500, position
    });
    assert.deepEqual([result.decision, result.reason], ["WAIT", "POSITION_RISK_FIELDS_INVALID"]);
    assert.equal(result.orderRouting, "DISABLED");
  }
});

test("a fresh quote for a different option contract cannot close the recorded position", () => {
  const position = {
    symbol: "NSE_NIFTY2027012825000CE",
    entryPremium: 100,
    targetPremium: 120,
    stopLossPremium: 90
  };
  const result = evaluateNiftyDecision(trustedSnapshot({ side: "PE", lastPrice: 150 }), {
    nowMs, dailyPnl: -500, dailyLossLimit: 500, position
  });
  assert.deepEqual([result.decision, result.reason], ["WAIT", "POSITION_CONTRACT_MISMATCH"]);
  assert.equal(result.orderRouting, "DISABLED");
});

test("invalid risk configuration fails closed before any decision", () => {
  for (const options of [
    { dailyLossLimit: 0 },
    { dailyLossLimit: -1 },
    { maxSnapshotAgeMs: 0 },
    { maxSpreadPct: 0 },
    { dailyPnl: Number.NaN }
  ]) {
    const result = evaluateNiftyDecision(trustedSnapshot(), { nowMs, ...options });
    assert.deepEqual([result.decision, result.reason], ["WAIT", "RISK_CONFIG_INVALID"]);
    assert.equal(result.orderRouting, "DISABLED");
  }
});
