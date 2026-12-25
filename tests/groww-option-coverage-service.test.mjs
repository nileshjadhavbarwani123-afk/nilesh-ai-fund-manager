import test from "node:test";
import assert from "node:assert/strict";
import { buildGrowwNiftyOptionCoverage } from "../lib/groww-option-coverage-service.mjs";

const nowMs = 1_800_000_000_000;
const expiry = "2026-12-31";
const strikes = [24950, 25000, 25050];
const instrumentRows = strikes.flatMap(strike => ["CE", "PE"].map(side => ({
  exchange: "NSE", trading_symbol: `NIFTY26DEC${strike}${side}`,
  groww_symbol: `NSE-NIFTY-31Dec26-${strike}-${side}`,
  instrument_type: side, segment: "FNO", underlying_symbol: "NIFTY",
  expiry_date: expiry, strike_price: String(strike), lot_size: "65", tick_size: "0.05"
})));
const csv = [
  "exchange,trading_symbol,groww_symbol,instrument_type,segment,underlying_symbol,expiry_date,strike_price,lot_size,tick_size",
  "NSE,NIFTY,NSE-NIFTY,INDEX,CASH,, ,0,1,0.05",
  ...instrumentRows.map(row => Object.values(row).join(","))
].join("\n");
const chain = {
  underlying_ltp: 25000,
  strikes: Object.fromEntries(strikes.map(strike => [String(strike), Object.fromEntries(["CE", "PE"].map(side => [side, {
    trading_symbol: `NIFTY26DEC${strike}${side}`, ltp: 100, open_interest: 5000,
    volume: 1200, greeks: { delta: side === "CE" ? 0.5 : -0.5, theta: -8, iv: 14.5 }
  }]))]))
};
const quote = async () => ({
  bid_price: 99.5, offer_price: 100.5, last_price: 100,
  volume: 1200, open_interest: 5000, oi_day_change: 25,
  last_trade_time: nowMs
});
const adapters = {
  getOptionChain: async () => chain,
  getOptionQuote: quote,
  getInstrumentCsv: async () => csv,
  expiry, nowMs,
  providerVerification: { provider: "groww", authenticated: true, liveDataEntitled: true }
};

test("builds six timestamped contracts from documented Groww chain and quote fields", async () => {
  const result = await buildGrowwNiftyOptionCoverage(adapters);
  assert.equal(result.accepted, true);
  assert.deepEqual(result.counts, { CE: 3, PE: 3 });
  assert.equal(result.contracts.length, 6);
  assert.equal(result.contracts[0].oiChange, 25);
  assert.equal(result.contracts[0].thetaPerDay, 8);
  assert.equal(result.contracts[0].quoteTsMs, nowMs);
  assert.equal(result.strategyEligible, false);
  assert.equal(result.orderRouting, "DISABLED");
});

test("fails closed when authentication or live-data entitlement is not verified", async () => {
  const result = await buildGrowwNiftyOptionCoverage({ ...adapters, providerVerification: null });
  assert.equal(result.reason, "GROWW_PROVIDER_NOT_VERIFIED");
  assert.equal(result.orderRouting, "DISABLED");
});

test("rejects incomplete option chain coverage before requesting quotes", async () => {
  const thin = { ...chain, strikes: { "25000": chain.strikes["25000"] } };
  const result = await buildGrowwNiftyOptionCoverage({ ...adapters, getOptionChain: async () => thin });
  assert.equal(result.reason, "GROWW_OPTION_CHAIN_COVERAGE_INSUFFICIENT");
});

test("rejects a missing per-contract quote timestamp instead of inventing one", async () => {
  const result = await buildGrowwNiftyOptionCoverage({
    ...adapters,
    getOptionQuote: async () => ({ bid_price: 99.5, offer_price: 100.5, last_price: 100, volume: 1, open_interest: 2, oi_day_change: 0 })
  });
  assert.equal(result.accepted, false);
  assert.equal(result.reason, "OPTION_CONTRACT_FIELDS_INVALID");
  assert.equal(result.strategyEligible, false);
});

test("selects three nearest strikes on both CE and PE sides", async () => {
  const result = await buildGrowwNiftyOptionCoverage(adapters);
  assert.deepEqual(result.contracts.filter(row => row.side === "CE").map(row => row.strike).sort((a,b)=>a-b), strikes);
  assert.deepEqual(result.contracts.filter(row => row.side === "PE").map(row => row.strike).sort((a,b)=>a-b), strikes);
});
