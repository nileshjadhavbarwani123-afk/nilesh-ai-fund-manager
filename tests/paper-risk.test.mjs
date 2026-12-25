import test from "node:test";
import assert from "node:assert/strict";
import { assessPaperEntry, calculatePaperNetPnl } from "../lib/paper-risk.mjs";

const freshSnapshot = overrides => ({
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
    bid: 0.705,
    ask: 0.71,
    lotSize: 65
  },
  ...overrides
});

test("unverified, stale, and future feeds fail closed", () => {
  assert.equal(assessPaperEntry(freshSnapshot({ sourceVerified: false })).reason, "FEED_NOT_VERIFIED");
  assert.equal(assessPaperEntry(freshSnapshot({ tsInMillis: Date.now() - 10000 })).reason, "QUOTE_STALE_OR_FUTURE");
  assert.equal(assessPaperEntry(freshSnapshot({ tsInMillis: Date.now() + 10000 })).reason, "QUOTE_STALE_OR_FUTURE");
});

test("verified market data without explicit strategy authorization is blocked", () => {
  assert.equal(assessPaperEntry(freshSnapshot({ strategyEligible: false })).reason, "STRATEGY_NOT_AUTHORIZED");
  assert.equal(assessPaperEntry(freshSnapshot({ strategyEligible: undefined })).reason, "STRATEGY_NOT_AUTHORIZED");
});

test("only valid NIFTY CE/PE contracts are eligible", () => {
  assert.equal(assessPaperEntry(freshSnapshot({ underlying: "BANKNIFTY" })).reason, "UNDERLYING_NOT_ALLOWED");
  assert.equal(assessPaperEntry(freshSnapshot({ option: { type: "SELL CE" } })).reason, "OPTION_TYPE_NOT_ALLOWED");
  assert.equal(assessPaperEntry(freshSnapshot({ option: { ...freshSnapshot().option, symbol: "NSE_BANKNIFTYCE" } })).reason, "OPTION_SYMBOL_INVALID");
  assert.equal(assessPaperEntry(freshSnapshot({ option: { ...freshSnapshot().option, type: "PE", symbol: "NSE_NIFTY2610024000PE" } })).signal, "BUY PE");
});

test("daily loss, consecutive loss, trade count, and open position locks apply", () => {
  assert.equal(assessPaperEntry(freshSnapshot({ dailyNetPnl: -100 })).reason, "DAILY_LOSS_LOCK");
  assert.equal(assessPaperEntry(freshSnapshot({ consecutiveLosses: 2 })).reason, "CONSECUTIVE_LOSS_LOCK");
  assert.equal(assessPaperEntry(freshSnapshot({ tradesToday: 2 })).reason, "DAILY_TRADE_LIMIT");
  assert.equal(assessPaperEntry(freshSnapshot({ positionOpen: true })).reason, "POSITION_ALREADY_OPEN");
});

test("invalid quotes and excessive lot risk fail closed", () => {
  assert.equal(assessPaperEntry(freshSnapshot({ option: { ...freshSnapshot().option, ask: 0 } })).reason, "BID_ASK_INVALID");
  assert.equal(assessPaperEntry(freshSnapshot({ option: { ...freshSnapshot().option, ask: 1, bid: 0.5 } })).reason, "SPREAD_TOO_WIDE");
  assert.equal(assessPaperEntry(freshSnapshot({ option: { ...freshSnapshot().option, ask: 10, bid: 9.99 } })).reason, "LOT_EXCEEDS_RISK_BUDGET");
});

test("invalid risk configuration can never disable a risk lock", () => {
  for (const limits of [
    { maxRiskPerTrade: NaN },
    { maxDailyLoss: Infinity },
    { maxConsecutiveLosses: 0 },
    { maxTradesPerDay: -1 },
    { maxQuoteAgeMs: NaN },
    { stopLossPct: 1 },
    { estimatedCharges: -1 },
    { adverseSlippagePct: -0.1 }
  ]) {
    assert.equal(assessPaperEntry(freshSnapshot(), limits).reason, "RISK_CONFIGURATION_INVALID");
  }
});

test("fractional or non-finite daily risk counters fail closed", () => {
  assert.equal(assessPaperEntry(freshSnapshot({ consecutiveLosses: 1.5 })).reason, "DAILY_RISK_STATE_INVALID");
  assert.equal(assessPaperEntry(freshSnapshot({ tradesToday: Infinity })).reason, "DAILY_RISK_STATE_INVALID");
});

test("quote freshness uses the caller-supplied clock deterministically", () => {\n  const tsInMillis = 100000;\n  const snapshot = freshSnapshot({ tsInMillis });\n  assert.equal(assessPaperEntry(snapshot, {}, 105000).allowed, true);\n  assert.equal(assessPaperEntry(snapshot, {}, 105001).reason, "QUOTE_STALE_OR_FUTURE");\n  assert.equal(assessPaperEntry(snapshot, {}, 106001).reason, "QUOTE_STALE_OR_FUTURE");\n  assert.equal(assessPaperEntry(snapshot, {}, 98999).allowed, true);\n  assert.equal(assessPaperEntry(snapshot, {}, 98998).reason, "QUOTE_STALE_OR_FUTURE");\n});\n\ntest("eligible entry remains paper-only and returns locked target and stop", () => {
  const result = assessPaperEntry(freshSnapshot());
  assert.equal(result.allowed, true);
  assert.equal(result.signal, "BUY CE");
  assert.equal(result.targetPremium, 0.92);
  assert.equal(result.stopLossPremium, 0.6);
  assert.equal(result.orderRouting, "DISABLED");
  assert.equal(result.mode, "PAPER");
});

test("paper net P/L deducts charges and slippage", () => {
  assert.equal(calculatePaperNetPnl({ entryPremium: 100, exitPremium: 110, quantity: 10, charges: 20, slippage: 5 }), 75);
  assert.throws(() => calculatePaperNetPnl({ entryPremium: -1, exitPremium: 2, quantity: 1 }), /PAPER_PNL_INPUT_OUT_OF_RANGE/);
});
