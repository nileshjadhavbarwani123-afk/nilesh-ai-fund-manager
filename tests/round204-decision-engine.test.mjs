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

test('daily loss limit blocks new entries', () => {
  assert.equal(evaluateNiftyDecision(base, { nowMs, dailyPnl: -500, dailyLossLimit: 500 }).reason, 'DAILY_LOSS_LIMIT_REACHED');
});

test('open position exits at target or stop loss, never routes an order', () => {
  const position = { symbol: base.option.symbol, entryPremium: 100, targetPremium: 120, stopLossPremium: 90, lastPrice: 120 };
  const result = evaluateNiftyDecision(base, { nowMs, position });
  assert.equal(result.decision, 'EXIT');
  assert.equal(result.reason, 'TARGET_REACHED');
  assert.equal(result.orderRouting, 'DISABLED');
  const stopped = evaluateNiftyDecision(base, { nowMs, position: { ...position, lastPrice: 90 } });
  assert.equal(stopped.reason, 'STOP_LOSS_REACHED');
});

test('open position with mismatched contract or invalid risk fields fails closed', () => {
  const position = { symbol: 'OTHER', entryPremium: 100, targetPremium: 120, stopLossPremium: 90, lastPrice: 105 };
  assert.equal(evaluateNiftyDecision(base, { nowMs, position }).reason, 'POSITION_CONTRACT_MISMATCH');
  assert.equal(evaluateNiftyDecision(base, { nowMs, position: { ...position, symbol: base.option.symbol, stopLossPremium: 110 } }).reason, 'POSITION_RISK_FIELDS_INVALID');
});
