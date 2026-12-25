import test from "node:test";
import assert from "node:assert/strict";
import { openPaperPosition, monitorPaperPosition } from "../lib/paper-position-lifecycle.mjs";

const baseSnapshot = (overrides = {}) => ({
  accepted: true,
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
    lastPrice: 0.71,
    lotSize: 65
  },
  ...overrides
});

const opened = () => openPaperPosition({ snapshot: baseSnapshot(), signal: "BUY CE" }).position;

test("opens a paper position only when source and strategy gates pass", () => {
  const result = openPaperPosition({ snapshot: baseSnapshot(), signal: "BUY CE" });
  assert.equal(result.accepted, true);
  assert.equal(result.status, "OPEN");
  assert.equal(result.position.mode, "PAPER");
  assert.equal(result.position.quantity, 65);
  assert.equal(result.orderRouting, "DISABLED");
});

test("requires an explicitly accepted snapshot before opening a paper position", () => {
  assert.equal(openPaperPosition({ snapshot: baseSnapshot({ accepted: false }), signal: "BUY CE" }).reason, "SNAPSHOT_NOT_ACCEPTED");
  const { accepted, ...missingAcceptance } = baseSnapshot();
  assert.equal(openPaperPosition({ snapshot: missingAcceptance, signal: "BUY CE" }).reason, "SNAPSHOT_NOT_ACCEPTED");
});

test("blocks unverified, unauthorized, mismatched and stale entries", () => {
  assert.equal(openPaperPosition({ snapshot: baseSnapshot({ sourceVerified: false }), signal: "BUY CE" }).reason, "FEED_NOT_VERIFIED");
  assert.equal(openPaperPosition({ snapshot: baseSnapshot({ strategyEligible: false }), signal: "BUY CE" }).reason, "STRATEGY_NOT_AUTHORIZED");
  assert.equal(openPaperPosition({ snapshot: baseSnapshot(), signal: "BUY PE" }).reason, "SIGNAL_CONTRACT_MISMATCH");
  assert.equal(openPaperPosition({ snapshot: baseSnapshot({ tsInMillis: Date.now() - 10000 }), signal: "BUY CE" }).reason, "QUOTE_STALE_OR_FUTURE");
});

test("risk counters cannot override feed verification or strategy authorization", () => {
  const unverified = openPaperPosition({
    snapshot: baseSnapshot({ sourceVerified: false }),
    riskState: { sourceVerified: true, strategyEligible: true },
    signal: "BUY CE"
  });
  const unauthorized = openPaperPosition({
    snapshot: baseSnapshot({ strategyEligible: false }),
    riskState: { strategyEligible: true },
    signal: "BUY CE"
  });
  assert.equal(unverified.reason, "FEED_NOT_VERIFIED");
  assert.equal(unauthorized.reason, "STRATEGY_NOT_AUTHORIZED");
});

test("holds an open position when no target or stop is reached", () => {
  const position = opened();
  const result = monitorPaperPosition({
    position,
    snapshot: baseSnapshot({ strategyEligible: false, option: { ...baseSnapshot().option, bid: 0.75, ask: 0.75375 } })
  });
  assert.equal(result.status, "OPEN");
  assert.equal(result.reason, "NO_EXIT_TRIGGER");
});

test("exits at target using executable bid and calculates net P/L after costs", () => {
  const position = opened();
  const result = monitorPaperPosition({
    position,
    snapshot: baseSnapshot({ strategyEligible: false, option: { ...baseSnapshot().option, bid: position.targetPremium, ask: position.targetPremium * 1.005 } })
  });
  assert.equal(result.status, "CLOSED");
  assert.equal(result.reason, "TARGET_REACHED");
  assert.ok(result.exit.netPnl < result.exit.grossPnl);
  assert.equal(result.orderRouting, "DISABLED");
});

test("exits at stop loss using executable bid", () => {
  const position = opened();
  const result = monitorPaperPosition({
    position,
    snapshot: baseSnapshot({ option: { ...baseSnapshot().option, bid: position.stopLossPremium, ask: position.stopLossPremium * 1.005 } })
  });
  assert.equal(result.status, "CLOSED");
  assert.equal(result.reason, "STOP_LOSS_REACHED");
  assert.equal(result.exit.outcome, "LOSS");
});

test("wide exit spreads cannot trigger a simulated fill", () => {
  const position = opened();
  const result = monitorPaperPosition({
    position,
    snapshot: baseSnapshot({ option: { ...baseSnapshot().option, bid: position.targetPremium, ask: position.targetPremium * 1.1 } })
  });
  assert.equal(result.status, "WAIT");
  assert.equal(result.reason, "EXIT_SPREAD_TOO_WIDE");
});

test("never closes on unverified, stale or mismatched quotes", () => {
  const position = opened();
  assert.equal(monitorPaperPosition({ position, snapshot: baseSnapshot({ sourceVerified: false }) }).reason, "EXIT_QUOTE_NOT_VERIFIED");
  assert.equal(monitorPaperPosition({ position, snapshot: baseSnapshot({ tsInMillis: Date.now() - 10000 }) }).reason, "EXIT_QUOTE_STALE_OR_FUTURE");
  assert.equal(monitorPaperPosition({ position, snapshot: baseSnapshot({ option: { ...baseSnapshot().option, symbol: "NSE_NIFTY2610024000PE" } }) }).reason, "EXIT_QUOTE_INVALID_OR_CONTRACT_MISMATCH");
  assert.equal(monitorPaperPosition({ position, snapshot: baseSnapshot({ underlying: "BANKNIFTY" }) }).reason, "EXIT_UNDERLYING_NOT_ALLOWED");
  assert.equal(monitorPaperPosition({ position, snapshot: baseSnapshot({ option: { ...baseSnapshot().option, type: "PE" } }) }).reason, "EXIT_QUOTE_INVALID_OR_CONTRACT_MISMATCH");
});

test("rejects malformed paper positions", () => {
  const position = opened();
  assert.equal(monitorPaperPosition({ position: { ...position, symbol: "NSE_BANKNIFTYCE" }, snapshot: baseSnapshot() }).reason, "PAPER_POSITION_INVALID");
  assert.equal(monitorPaperPosition({ position: { ...position, side: "SELL CE" }, snapshot: baseSnapshot() }).reason, "PAPER_POSITION_INVALID");
});
