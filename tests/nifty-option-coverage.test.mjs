import test from "node:test";
import assert from "node:assert/strict";
import { validateNiftyOptionCoverage } from "../lib/nifty-option-coverage.mjs";

const nowMs = 1_800_000_000_000;
const make = (side, strike, index = 0) => ({
  symbol: `NSE_NIFTY26DEC${String(strike).padStart(5, "0")}${side}`,
  side, strike, expiry: "2026-12-31", bid: 100, ask: 101, ltp: 100.5,
  volume: 1000 + index, oi: 5000 + index, oiChange: -20 + index,
  iv: 14.5, delta: side === "CE" ? 0.52 : -0.48, thetaPerDay: -8.2,
  lotSize: 65, quoteTsMs: nowMs - 1000
});
const chain = () => ({
  accepted: true, sourceVerified: true, underlying: "NIFTY",
  contracts: [
    make("CE", 25000, 0), make("CE", 25050, 1), make("CE", 25100, 2),
    make("PE", 25000, 3), make("PE", 24950, 4), make("PE", 24900, 5)
  ]
});

test("accepts six fresh, complete contracts with at least three CE and three PE", () => {
  const result = validateNiftyOptionCoverage(chain(), { nowMs });
  assert.equal(result.accepted, true);
  assert.deepEqual(result.counts, { CE: 3, PE: 3 });
  assert.equal(result.contracts.length, 6);
  assert.equal(result.strategyEligible, false);
  assert.equal(result.orderRouting, "DISABLED");
});

test("rejects unverified or unaccepted provider data", () => {
  const unverified = chain(); unverified.sourceVerified = false;
  assert.equal(validateNiftyOptionCoverage(unverified, { nowMs }).reason, "OPTION_CHAIN_SOURCE_UNVERIFIED");
  const unaccepted = chain(); unaccepted.accepted = false;
  assert.equal(validateNiftyOptionCoverage(unaccepted, { nowMs }).reason, "OPTION_CHAIN_SOURCE_NOT_ACCEPTED");
});

test("rejects insufficient CE/PE coverage", () => {
  const input = chain(); input.contracts.pop();
  assert.equal(validateNiftyOptionCoverage(input, { nowMs }).reason, "OPTION_CHAIN_COVERAGE_INSUFFICIENT");
  const onlyCalls = chain(); onlyCalls.contracts = onlyCalls.contracts.filter(row => row.side === "CE");
  assert.equal(validateNiftyOptionCoverage(onlyCalls, { nowMs }).reason, "OPTION_CHAIN_COVERAGE_INSUFFICIENT");
});

test("rejects missing metrics, duplicate symbols and invalid bid/ask", () => {
  const missing = chain(); delete missing.contracts[0].thetaPerDay;
  assert.equal(validateNiftyOptionCoverage(missing, { nowMs }).reason, "OPTION_CONTRACT_FIELDS_INVALID");
  const duplicate = chain(); duplicate.contracts[1].symbol = duplicate.contracts[0].symbol;
  assert.equal(validateNiftyOptionCoverage(duplicate, { nowMs }).reason, "OPTION_CHAIN_DUPLICATE_SYMBOL");
  const crossed = chain(); crossed.contracts[0].bid = 102;
  assert.equal(validateNiftyOptionCoverage(crossed, { nowMs }).reason, "OPTION_CHAIN_BID_ASK_CROSSED");
});

test("rejects stale or future quote timestamps", () => {
  const stale = chain(); stale.contracts[0].quoteTsMs = nowMs - 5001;
  assert.equal(validateNiftyOptionCoverage(stale, { nowMs }).reason, "OPTION_CHAIN_QUOTE_STALE_OR_FUTURE");
  const future = chain(); future.contracts[0].quoteTsMs = nowMs + 1001;
  assert.equal(validateNiftyOptionCoverage(future, { nowMs }).reason, "OPTION_CHAIN_QUOTE_STALE_OR_FUTURE");
});

test("rejects mixed expiries and lot sizes", () => {
  const expiries = chain(); expiries.contracts[0].expiry = "2027-01-07";
  assert.equal(validateNiftyOptionCoverage(expiries, { nowMs }).reason, "OPTION_CHAIN_MIXED_EXPIRIES");
  const lots = chain(); lots.contracts[0].lotSize = 75;
  assert.equal(validateNiftyOptionCoverage(lots, { nowMs }).reason, "OPTION_CHAIN_MIXED_LOT_SIZES");
});

test("rejects wide spreads and invalid Greeks", () => {
  const spread = chain(); spread.contracts[0].ask = 110;
  assert.equal(validateNiftyOptionCoverage(spread, { nowMs }).reason, "OPTION_CHAIN_SPREAD_TOO_WIDE");
  const delta = chain(); delta.contracts[0].delta = 1.2;
  assert.equal(validateNiftyOptionCoverage(delta, { nowMs }).reason, "OPTION_CONTRACT_FIELDS_INVALID");
});
