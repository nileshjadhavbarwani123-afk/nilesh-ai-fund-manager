import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNiftySnapshot, calculateEma, calculateRsi, calculateVwap } from '../lib/market-snapshot.mjs';

const now = 1_800_000_000_000;
const candles = Array.from({length: 30}, (_, i) => ({
  timestamp: now - (29 - i) * 60_000,
  open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1000 + i
}));
const input = () => ({
  underlyingQuote: { ltp: 20000, last_trade_time: now },
  candles,
  optionQuote: { symbol: 'NSE_NIFTY2500025000CE', bid: 100, ask: 101, last_price: 100.5, last_trade_time: now },
  contract: { symbol: 'NSE_NIFTY2500025000CE', lotSize: 75, tickSize: 0.05 }
});

test('EMA, RSI and VWAP return finite indicators for valid history', () => {
  assert.equal(calculateEma([1,2,3,4,5], 3), 4);
  assert.equal(calculateRsi(Array.from({length:16}, (_,i)=>100+i), 14), 100);
  assert.ok(calculateVwap(candles) > 0);
});

test('valid provider records assemble into a read-only NIFTY snapshot', () => {
  const result = buildNiftySnapshot(input(), {nowMs: now});
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'READY');
  assert.equal(result.option.type, 'CE');
  assert.equal(result.option.lotSize, 75);
  assert.equal(result.strategyEligible, false);
  assert.equal(result.sourceVerified, false);
  assert.equal(result.orderRouting, 'DISABLED');
  assert.ok(Number.isFinite(result.indicators.ema9));
  assert.ok(Number.isFinite(result.indicators.ema21));
  assert.ok(Number.isFinite(result.indicators.vwap));
  assert.ok(Number.isFinite(result.indicators.rsi));
  assert.ok(Number.isFinite(result.indicators.momentum));
});

test('source verification must be explicitly true', () => {
  const unverified = input();
  assert.equal(buildNiftySnapshot(unverified, {nowMs: now}).sourceVerified, false);
  unverified.sourceVerified = true;
  assert.equal(buildNiftySnapshot(unverified, {nowMs: now}).sourceVerified, true);
});

test('stale or future quotes fail closed', () => {
  const stale = input(); stale.optionQuote.last_trade_time = now - 5001;
  assert.equal(buildNiftySnapshot(stale, {nowMs: now}).reason, 'QUOTE_STALE_OR_FUTURE');
  const future = input(); future.underlyingQuote.last_trade_time = now + 2000;
  assert.equal(buildNiftySnapshot(future, {nowMs: now}).reason, 'QUOTE_STALE_OR_FUTURE');
});

test('missing, crossed, wide-spread and mismatched option data fail closed', () => {
  assert.equal(buildNiftySnapshot(null, {nowMs: now}).reason, 'INPUT_MISSING');
  const crossed = input(); crossed.optionQuote.bid = 102;
  assert.equal(buildNiftySnapshot(crossed, {nowMs: now}).reason, 'OPTION_BID_ASK_CROSSED');
  const wide = input(); wide.optionQuote.ask = 110;
  assert.equal(buildNiftySnapshot(wide, {nowMs: now}).reason, 'OPTION_SPREAD_TOO_WIDE');
  const mismatch = input(); mismatch.contract.symbol = 'NSE_NIFTY2500025000PE';
  assert.equal(buildNiftySnapshot(mismatch, {nowMs: now}).reason, 'OPTION_CONTRACT_MISMATCH');
});

test('bad candle ordering, malformed candles and insufficient history fail closed', () => {
  const unordered = input(); unordered.candles[2].timestamp = unordered.candles[1].timestamp;
  assert.equal(buildNiftySnapshot(unordered, {nowMs: now}).reason, 'CANDLE_ORDER_INVALID');
  const malformed = input(); malformed.candles[4].high = 1;
  assert.equal(buildNiftySnapshot(malformed, {nowMs: now}).reason, 'CANDLE_HISTORY_INVALID');
  const short = input(); short.candles = short.candles.slice(-10);
  assert.equal(buildNiftySnapshot(short, {nowMs: now}).reason, 'CANDLE_HISTORY_INVALID');
});

test('invalid contract reference is rejected', () => {
  const bad = input(); bad.contract.lotSize = null;
  assert.equal(buildNiftySnapshot(bad, {nowMs: now}).reason, 'CONTRACT_REFERENCE_INVALID');
});

test('timestamp coercion and invalid validator clocks fail closed', () => {
  for (const invalidTime of [true, false, null, '', '   ', {}, []]) {
    const badUnderlying = input();
    badUnderlying.underlyingQuote.last_trade_time = invalidTime;
    assert.equal(buildNiftySnapshot(badUnderlying, {nowMs: now}).reason, 'QUOTE_FIELDS_INVALID');
    const badOption = input();
    badOption.optionQuote.last_trade_time = invalidTime;
    assert.equal(buildNiftySnapshot(badOption, {nowMs: now}).reason, 'QUOTE_FIELDS_INVALID');
  }
  assert.equal(buildNiftySnapshot(input(), {nowMs: true}).reason, 'SNAPSHOT_VALIDATION_CONFIG_INVALID');
  assert.equal(buildNiftySnapshot(input(), {nowMs: now, maxAgeMs: 0}).reason, 'SNAPSHOT_VALIDATION_CONFIG_INVALID');
});
