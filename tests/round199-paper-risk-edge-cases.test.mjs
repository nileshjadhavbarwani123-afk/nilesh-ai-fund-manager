import test from "node:test";
import assert from "node:assert/strict";
import { assessPaperEntry, calculatePaperNetPnl } from "../lib/paper-risk.mjs";

const snapshot = overrides => ({
  sourceVerified: true,
  strategyEligible: true,
  tsInMillis: Date.now(),
  underlying: "NIFTY",
  dailyNetPnl: 0,
  consecutiveLosses: 0,
  tradesToday: 0,
  positionOpen: false,
  option: {
    symbol: "NSE_NIFTY2610024000CE",
    type: "CE",
    bid: 99.5,
    ask: 100,
    lotSize: 1
  },
  ...overrides
});

test("missing and malformed snapshots fail closed", () => {
  for (const input of [null, undefined, {}, "NIFTY", 42, []]) {
    const result = assessPaperEntry(input);
    assert.equal(result.allowed, false);
    assert.equal(result.signal, "WAIT");
    assert.equal(result.orderRouting, "DISABLED");
  }
  assert.equal(assessPaperEntry(null).reason, "SNAPSHOT_MISSING");
});

test("invalid exchange timestamps fail closed", () => {
  for (const tsInMillis of [0, -1, NaN, Infinity, "not-a-time", null, true, ""]) {
    assert.equal(assessPaperEntry(snapshot({ tsInMillis })).reason, "EXCHANGE_TIMESTAMP_INVALID");
  }
});

test("CE and PE decisions are paper-only and never authorize broker routing", () => {
  const ce = assessPaperEntry(snapshot());
  const pe = assessPaperEntry(snapshot({
    option: { symbol: "NSE_NIFTY2610024000PE", type: "PE", bid: 99.5, ask: 100, lotSize: 1 }
  }));
  for (const result of [ce, pe]) {
    assert.equal(result.allowed, true);
    assert.equal(result.mode, "PAPER");
    assert.equal(result.orderRouting, "DISABLED");
    assert.ok(result.targetPremium > result.entryPremium);
    assert.ok(result.stopLossPremium < result.entryPremium);
  }
  assert.equal(ce.signal, "BUY CE");
  assert.equal(pe.signal, "BUY PE");
});

test("risk gate rejects malformed daily P/L and counters including null and booleans", () => {
  for (const [field, value] of [
    ["dailyNetPnl", "bad"], ["dailyNetPnl", null], ["dailyNetPnl", true],
    ["consecutiveLosses", -1], ["consecutiveLosses", null], ["consecutiveLosses", false],
    ["tradesToday", -1], ["tradesToday", null], ["tradesToday", ""]
  ]) {
    assert.equal(assessPaperEntry(snapshot({ [field]: value })).reason, "DAILY_RISK_STATE_INVALID");
  }
});

test("paper P/L correctly handles a losing trade and zero-premium exit", () => {
  assert.equal(calculatePaperNetPnl({ entryPremium: 100, exitPremium: 90, quantity: 2, charges: 4, slippage: 2 }), -26);
  assert.equal(calculatePaperNetPnl({ entryPremium: 100, exitPremium: 0, quantity: 1 }), -100);
});

test("paper P/L rejects non-finite, coercive and negative cost inputs", () => {
  for (const value of [Infinity, null, true, ""]) {
    assert.throws(
      () => calculatePaperNetPnl({ entryPremium: 100, exitPremium: 110, quantity: 1, charges: value }),
      /PAPER_PNL_INPUT_INVALID/
    );
  }
  assert.throws(
    () => calculatePaperNetPnl({ entryPremium: 100, exitPremium: 110, quantity: 1, slippage: -1 }),
    /PAPER_PNL_INPUT_OUT_OF_RANGE/
  );
});
