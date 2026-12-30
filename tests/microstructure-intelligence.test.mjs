import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMicroCandles, analyzeOrderBook, analyzeLiquiditySnapshots } from "../lib/microstructure-intelligence.mjs";

test("micro candle features describe body, wick, close location and relative volume", () => {
  const candles = Array.from({ length: 21 }, (_, i) => ({
    timestamp: 1_700_000_000_000 + i * 300_000,
    open: 100, high: 101, low: 99, close: 100.2, volume: 100
  }));
  candles[20] = { timestamp: 1_700_000_000_000 + 20 * 300_000,
    open: 100, high: 105, low: 99, close: 104.5, volume: 200 };
  const result = analyzeMicroCandles(candles);
  assert.equal(result.available, true);
  assert.equal(result.direction, "BULLISH");
  assert.equal(result.volumeExpansion, "HIGH");
  assert.ok(result.signals.includes("STRONG_CLOSE_NEAR_HIGH"));
  assert.ok(result.signals.includes("RELATIVE_VOLUME_EXPANSION"));
});

test("micro candle analysis fails closed on stale ordering or insufficient history", () => {
  assert.equal(analyzeMicroCandles([]).reason, "CANDLE_HISTORY_INSUFFICIENT");
  const candles = Array.from({ length: 21 }, (_, i) => ({
    timestamp: 1_700_000_000_000 + i * 300_000,
    open: 100, high: 101, low: 99, close: 100, volume: 100
  }));
  candles[20].timestamp = candles[19].timestamp;
  assert.equal(analyzeMicroCandles(candles).reason, "CANDLE_ORDER_INVALID");
});

test("order book imbalance reports bid-side dominance", () => {
  const result = analyzeOrderBook({
    buy: [{ price: 100, quantity: 300 }, { price: 99.9, quantity: 200 }],
    sell: [{ price: 100.1, quantity: 100 }, { price: 100.2, quantity: 100 }]
  });
  assert.equal(result.available, true);
  assert.equal(result.pressure, "BUY_SIDE_DOMINANT");
  assert.ok(result.imbalance > 0.4);
});

test("order book refuses missing, invalid, crossed and incorrectly ordered depth", () => {
  assert.equal(analyzeOrderBook(null).reason, "ORDER_BOOK_DEPTH_UNAVAILABLE");
  assert.equal(analyzeOrderBook({ buy: [{ price: 100, quantity: 1 }], sell: [{ price: 99, quantity: 1 }] }).reason,
    "ORDER_BOOK_CROSSED_OR_LOCKED");
  assert.equal(analyzeOrderBook({
    buy: [{ price: 100, quantity: 10 }, { price: 100.1, quantity: 10 }],
    sell: [{ price: 100.2, quantity: 10 }, { price: 100.3, quantity: 10 }]
  }).reason, "ORDER_BOOK_LEVEL_ORDER_INVALID");
});


test("liquidity tracking compares sequential depth and reports persistence without claiming absorption", () => {
  const snapshots = [0, 15_000, 30_000].map((timestamp, i) => ({
    timestamp: 1_700_000_000_000 + timestamp,
    books: [{
      symbol: "NIFTY-25000-CE", available: true, bestBid: 100,
      bestAsk: 100.1, bidQuantity: 100 + i * 30, askQuantity: 200
    }]
  }));
  const result = analyzeLiquiditySnapshots(snapshots, {
    nowMs: 1_700_000_030_000, maxAgeMs: 45_000
  });
  assert.equal(result.available, true);
  assert.equal(result.evidence, "DEPTH_CHANGE_ONLY");
  assert.equal(result.changes[0].direction, "BID_LIQUIDITY_ADDED");
  assert.equal(result.changes[0].persistenceSnapshots, 3);
  assert.match(result.interpretation, /no absorption claim/i);
});

test("liquidity tracking fails closed for stale, unordered, invalid and missing history", () => {
  const base = { books: [{ symbol: "NIFTY-CE", available: true, bestBid: 100,
    bestAsk: 100.1, bidQuantity: 100, askQuantity: 100 }] };
  assert.equal(analyzeLiquiditySnapshots([]).reason, "LIQUIDITY_HISTORY_INSUFFICIENT_OR_OPTIONS_INVALID");
  assert.equal(analyzeLiquiditySnapshots([
    { ...base, timestamp: 1000 }, { ...base, timestamp: 2000 }
  ], { nowMs: 100_000 }).reason, "LIQUIDITY_SNAPSHOT_STALE");
  assert.equal(analyzeLiquiditySnapshots([
    { ...base, timestamp: 2000 }, { ...base, timestamp: 1000 }
  ], { nowMs: 2000 }).reason, "LIQUIDITY_TIMESTAMP_ORDER_INVALID");
  assert.equal(analyzeLiquiditySnapshots([
    { ...base, timestamp: 1000 }, { ...base, timestamp: 2000,
      books: [{ ...base.books[0], bidQuantity: 0 }] }
  ], { nowMs: 2000 }).reason, "LIQUIDITY_BOOK_DATA_INVALID");
});
