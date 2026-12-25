import test from "node:test";
import assert from "node:assert/strict";
import { toNiftyPaperEngineSnapshot } from "../lib/nifty-paper-snapshot-adapter.mjs";

const nowMs = 1_800_000_000_000;
const base = { accepted: true, snapshot: {
  type: "market_snapshot", sourceVerified: true, underlying: "NIFTY",
  tsInMillis: nowMs, ltp: 25000, ema9: 25002, ema21: 24995,
  vwap: 24998, rsi: 58, momentum: 3
}};
const contracts = ["CE", "PE"].flatMap(side => [24950, 25000, 25050].map(strike => ({
  symbol: `NSE_NIFTY2026123125000${side}`.replace("25000", String(strike)),
  side, strike, expiry: "2026-12-31", bid: 99.5, ask: 100.5, ltp: 100,
  volume: 1200, oi: 5000, oiChange: 25, iv: 14.5,
  delta: side === "CE" ? 0.5 : -0.5, thetaPerDay: 8, lotSize: 65, quoteTsMs: nowMs
})));
const coverage = { accepted: true, sourceVerified: true, underlying: "NIFTY", contracts };

test("maps a verified 3 CE + 3 PE feed to the browser paper snapshot contract", () => {
  const result = toNiftyPaperEngineSnapshot(base, coverage, { nowMs });
  assert.equal(result.accepted, true);
  assert.equal(result.snapshot.type, "market_snapshot");
  assert.equal(result.snapshot.sourceVerified, true);
  assert.equal(result.snapshot.options.length, 6);
  assert.equal(result.snapshot.options.filter(x => x.type === "CE").length, 3);
  assert.equal(result.snapshot.options.filter(x => x.type === "PE").length, 3);
  assert.equal(result.snapshot.options[0].oi, 5000);
  assert.equal(result.snapshot.options[0].thetaPerDay, 8);
  assert.equal(result.strategyEligible, false);
  assert.equal(result.orderRouting, "DISABLED");
});

test("uses the oldest provider event timestamp for combined freshness", () => {
  const older = contracts.map((row, i) => ({ ...row, quoteTsMs: i === 2 ? nowMs - 4000 : nowMs }));
  const result = toNiftyPaperEngineSnapshot(base, { ...coverage, contracts: older }, { nowMs });
  assert.equal(result.accepted, true);
  assert.equal(result.snapshot.tsInMillis, nowMs - 4000);
});

test("rejects stale quote, missing indicators and incomplete coverage", () => {
  const stale = contracts.map((row, i) => ({ ...row, quoteTsMs: i === 0 ? nowMs - 5001 : nowMs }));
  assert.equal(toNiftyPaperEngineSnapshot(base, { ...coverage, contracts: stale }, { nowMs }).reason, "OPTION_CONTRACT_QUOTE_STALE");
  assert.equal(toNiftyPaperEngineSnapshot({ ...base, snapshot: { ...base.snapshot, vwap: null } }, coverage, { nowMs }).reason, "UNDERLYING_INDICATORS_INVALID");
  assert.equal(toNiftyPaperEngineSnapshot(base, { ...coverage, contracts: contracts.slice(0, 5) }, { nowMs }).reason, "OPTION_COVERAGE_MUST_BE_EXACTLY_3_CE_3_PE");
});

test("rejects mixed lots and duplicate symbols", () => {
  const mixed = contracts.map((row, i) => ({ ...row, lotSize: i === 5 ? 25 : 65 }));
  assert.equal(toNiftyPaperEngineSnapshot(base, { ...coverage, contracts: mixed }, { nowMs }).reason, "OPTION_COVERAGE_MIXED_EXPIRY_OR_LOT_SIZE");
  const duplicate = contracts.map(row => ({ ...row }));
  duplicate[1].symbol = duplicate[0].symbol;
  assert.equal(toNiftyPaperEngineSnapshot(base, { ...coverage, contracts: duplicate }, { nowMs }).reason, "OPTION_CONTRACT_DUPLICATE_SYMBOL");
});

test("never upgrades strategy authorization or broker routing", () => {
  const result = toNiftyPaperEngineSnapshot(base, coverage, { nowMs });
  assert.equal(result.strategyEligible, false);
  assert.equal(result.snapshot.orderRouting, undefined);
  assert.equal(result.orderRouting, "DISABLED");
});


test("caller-supplied authorization flags cannot unlock a combined paper snapshot", async () => {
  const { toNiftyDecisionSnapshot } = await import("../lib/nifty-decision-adapter.mjs");
  const { evaluateNiftyDecision } = await import("../lib/decision-engine.mjs");
  const result = toNiftyPaperEngineSnapshot(
    {
      ...base,
      strategyEligible: true,
      snapshot: { ...base.snapshot, strategyEligible: true }
    },
    {
      ...coverage,
      strategyEligible: true,
      contracts: contracts.map(row => ({ ...row, strategyEligible: true }))
    },
    { nowMs }
  );
  assert.equal(result.accepted, true);
  assert.equal(result.strategyEligible, false);
  assert.equal(result.orderRouting, "DISABLED");

  const mapped = toNiftyDecisionSnapshot({
    ...result,
    strategyEligible: true,
    snapshot: {
      ...result.snapshot,
      strategyEligible: true,
      options: result.snapshot.options.map(option => ({
        ...option,
        side: option.type
      }))
    }
  });
  assert.equal(mapped.strategyEligible, false);
  const decision = evaluateNiftyDecision(mapped, { nowMs });
  assert.equal(decision.decision, "WAIT");
  assert.equal(decision.reason, "STRATEGY_NOT_AUTHORIZED");
  assert.equal(decision.orderRouting, "DISABLED");
});
