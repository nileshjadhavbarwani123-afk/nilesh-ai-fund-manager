import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateNiftyDecision } from '../lib/decision-engine.mjs';

const nowMs = 1_800_000_000_000;
const base = {
  accepted: true,
  sourceVerified: true,
  strategyEligible: true,
  tsInMillis: nowMs,
  underlyingLtp: 25000,
  indicators: { ema9: 25010, ema21: 25000, vwap: 24990, rsi: 60, momentum: 12 },
  option: { type: 'CE', symbol: 'NSE_NIFTY25DEC25000CE', bid: 100, ask: 101, lastPrice: 100.5 }
};

test('confirmed bullish setup suggests BUY CE without routing an order', () => {
  const result = evaluateNiftyDecision(base, { nowMs });
  assert.equal(result.decision, 'BUY CE');
  assert.equal(result.orderRouting, 'DISABLED');
  assert.equal(result.optionSymbol, base.option.symbol);
});

test('confirmed bearish setup suggests BUY PE', () => {
  const snapshot = {
    ...base,
    underlyingLtp: 24970,
    indicators: { ema9: 24980, ema21: 25000, vwap: 24990, rsi: 40, momentum: -10 },
    option: { ...base.option, type: 'PE', symbol: 'NSE_NIFTY25DEC25000PE' }
  };
  assert.equal(evaluateNiftyDecision(snapshot, { nowMs }).decision, 'BUY PE');
});

test('unverified source and unauthorized strategy always WAIT', () => {
  assert.equal(evaluateNiftyDecision({ ...base, sourceVerified: false }, { nowMs }).reason, 'MARKET_SOURCE_NOT_VERIFIED');
  assert.equal(evaluateNiftyDecision({ ...base, strategyEligible: false }, { nowMs }).reason, 'STRATEGY_NOT_AUTHORIZED');
});

test('stale snapshots, wide spreads and mixed indicators WAIT', () => {
  assert.equal(evaluateNiftyDecision({ ...base, tsInMillis: nowMs - 6000 }, { nowMs }).reason, 'SNAPSHOT_STALE_OR_FUTURE');
  assert.equal(evaluateNiftyDecision({ ...base, option: { ...base.option, ask: 104 } }, { nowMs }).reason, 'OPTION_SPREAD_TOO_WIDE');
  assert.equal(evaluateNiftyDecision({ ...base, indicators: { ...base.indicators, rsi: 50 } }, { nowMs }).decision, 'WAIT');
});

test('daily loss limit blocks new entries and exits an open position', () => {
  assert.equal(evaluateNiftyDecision(base, { nowMs, dailyPnl: -500, dailyLossLimit: 500 }).reason, 'DAILY_LOSS_LIMIT_REACHED');
  const position = { symbol: base.option.symbol, entryPremium: 100, targetPremium: 120, stopLossPremium: 90 };
  assert.equal(evaluateNiftyDecision(base, { nowMs, dailyPnl: -500, dailyLossLimit: 500, position }).reason, 'DAILY_LOSS_LIMIT_REACHED');
});

test('open position exits at target or stop using the current verified quote only', () => {
  const position = { symbol: base.option.symbol, entryPremium: 100, targetPremium: 120, stopLossPremium: 90, lastPrice: 120 };
  const target = { ...base, option: { ...base.option, lastPrice: 120 } };
  const result = evaluateNiftyDecision(target, { nowMs, position });
  assert.equal(result.decision, 'EXIT');
  assert.equal(result.reason, 'TARGET_REACHED');
  assert.equal(result.orderRouting, 'DISABLED');
  const stopped = { ...base, option: { ...base.option, lastPrice: 90 } };
  assert.equal(evaluateNiftyDecision(stopped, { nowMs, position }).reason, 'STOP_LOSS_REACHED');
});

test('stale or unverified market data cannot trigger a price-based exit', () => {
  const position = { symbol: base.option.symbol, entryPremium: 100, targetPremium: 120, stopLossPremium: 90, lastPrice: 120 };
  assert.equal(evaluateNiftyDecision({ ...base, tsInMillis: nowMs - 6000, option: { ...base.option, lastPrice: 120 } }, { nowMs, position }).reason, 'SNAPSHOT_STALE_OR_FUTURE');
  assert.equal(evaluateNiftyDecision({ ...base, sourceVerified: false, option: { ...base.option, lastPrice: 120 } }, { nowMs, position }).reason, 'MARKET_SOURCE_NOT_VERIFIED');
});

test('open position with mismatched contract or invalid risk fields fails closed', () => {
  const position = { symbol: 'OTHER', entryPremium: 100, targetPremium: 120, stopLossPremium: 90 };
  assert.equal(evaluateNiftyDecision(base, { nowMs, position }).reason, 'POSITION_CONTRACT_MISMATCH');
  assert.equal(evaluateNiftyDecision(base, { nowMs, position: { ...position, symbol: base.option.symbol, stopLossPremium: 110 } }).reason, 'POSITION_RISK_FIELDS_INVALID');
});

test('invalid option symbols fail closed', () => {
  assert.equal(evaluateNiftyDecision({ ...base, option: { ...base.option, symbol: 'BANKNIFTYCE' } }, { nowMs }).reason, 'SNAPSHOT_FIELDS_INVALID');
});
