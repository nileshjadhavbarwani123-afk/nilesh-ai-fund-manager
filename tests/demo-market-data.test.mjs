import test from "node:test";
import assert from "node:assert/strict";
import { buildDemoMarketInput, DEMO_DATA_SOURCE } from "../lib/demo-market-data.mjs";
import { buildNiftySnapshot } from "../lib/market-snapshot.mjs";
import { evaluateNiftyDecision } from "../lib/decision-engine.mjs";

const nowMs = 1_800_000_000_000;

test("demo adapter produces a valid but explicitly unverified snapshot", () => {
  const input = buildDemoMarketInput({ nowMs, direction: "BULLISH" });
  const snapshot = buildNiftySnapshot(input, { nowMs });
  assert.equal(input.dataSource, DEMO_DATA_SOURCE);
  assert.equal(input.sourceVerified, false);
  assert.equal(input.strategyEligible, false);
  assert.equal(input.candles.length, 30);
  assert.equal(snapshot.accepted, true);
  assert.equal(snapshot.option.type, "CE");
  assert.equal(snapshot.sourceVerified, false);
  assert.equal(snapshot.strategyEligible, false);
  const decision = evaluateNiftyDecision(snapshot, { nowMs });
  assert.equal(decision.decision, "WAIT");
  assert.equal(decision.reason, "MARKET_SOURCE_NOT_VERIFIED");
});

test("bearish and sideways scenarios are deterministic", () => {
  const bearish = buildDemoMarketInput({ nowMs, direction: "BEARISH" });
  const sideways = buildDemoMarketInput({ nowMs, direction: "SIDEWAYS" });
  assert.equal(bearish.optionQuote.symbol.endsWith("PE"), true);
  assert.equal(sideways.candles.at(-1).close, sideways.candles.at(-2).close);
});

test("invalid demo inputs are rejected", () => {
  assert.throws(() => buildDemoMarketInput({ nowMs, direction: "UNKNOWN" }), /DEMO_INPUT_INVALID/);
  assert.throws(() => buildDemoMarketInput({ nowMs, optionPremium: 0 }), /DEMO_INPUT_INVALID/);
});
