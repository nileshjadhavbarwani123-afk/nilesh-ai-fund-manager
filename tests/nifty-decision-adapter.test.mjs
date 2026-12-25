import test from "node:test";
import assert from "node:assert/strict";
import { toNiftyDecisionSnapshot } from "../lib/nifty-decision-adapter.mjs";
import { evaluateNiftyDecision } from "../lib/decision-engine.mjs";

const now = 1_800_000_000_000;
const assembled = (overrides = {}) => ({
  accepted: true,
  strategyEligible: false,
  snapshot: {
    underlying: "NIFTY",
    sourceVerified: true,
    tsInMillis: now,
    ltp: 25010,
    ema9: 25008,
    ema21: 25002,
    vwap: 25000,
    rsi: 62,
    momentum: 4,
    options: [{
      symbol: "NSE_NIFTY2027012825000CE",
      side: "CE",
      bid: 99.5,
      ask: 100.5,
      ltp: 100,
      lotSize: 65
    }]
  },
  ...overrides
});

test("adapts an assembled provider snapshot to the decision engine shape", () => {
  const mapped = toNiftyDecisionSnapshot(assembled());
  assert.equal(mapped.accepted, true);
  assert.equal(mapped.sourceVerified, true);
  assert.equal(mapped.strategyEligible, false);
  assert.equal(mapped.underlyingLtp, 25010);
  assert.equal(mapped.option.type, "CE");
  assert.equal(mapped.option.lastPrice, 100);
  assert.equal(mapped.orderRouting, "DISABLED");
});

test("provider verification alone still produces WAIT, never an entry signal", () => {
  const mapped = toNiftyDecisionSnapshot(assembled());
  const decision = evaluateNiftyDecision(mapped, { nowMs: now });
  assert.equal(decision.decision, "WAIT");
  assert.equal(decision.reason, "STRATEGY_NOT_AUTHORIZED");
  assert.equal(decision.orderRouting, "DISABLED");
});

test("rejects failed assemblies and invalid option selections", () => {
  assert.equal(toNiftyDecisionSnapshot({ accepted: false, reason: "STALE" }).reason, "STALE");
  assert.equal(toNiftyDecisionSnapshot(assembled(), 1).reason, "DECISION_OPTION_NOT_AVAILABLE");
  assert.equal(toNiftyDecisionSnapshot(assembled({
    snapshot: { ...assembled().snapshot, underlying: "BANKNIFTY" }
  })).reason, "ASSEMBLED_SNAPSHOT_FIELDS_INVALID");
});

test("unverified input remains unverified after adaptation", () => {
  const result = toNiftyDecisionSnapshot(assembled({
    snapshot: { ...assembled().snapshot, sourceVerified: false }
  }));
  assert.equal(result.sourceVerified, false);
  assert.equal(result.strategyEligible, false);
});

test("caller-supplied strategy authorization cannot unlock the decision adapter", () => {
  const input = assembled({
    strategyEligible: true,
    snapshot: { ...assembled().snapshot, strategyEligible: true }
  });
  const mapped = toNiftyDecisionSnapshot(input);
  assert.equal(mapped.strategyEligible, false);
  const decision = evaluateNiftyDecision(mapped, { nowMs: now });
  assert.equal(decision.decision, "WAIT");
  assert.equal(decision.reason, "STRATEGY_NOT_AUTHORIZED");
  assert.equal(decision.orderRouting, "DISABLED");
});
