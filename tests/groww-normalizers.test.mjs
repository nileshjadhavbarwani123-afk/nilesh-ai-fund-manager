import test from "node:test";
import assert from "node:assert/strict";
import {
  parseGrowwExchangeTime,
  normalizeGrowwCandles,
  normalizeGrowwInstrument
} from "../lib/groww-normalizers.mjs";

test("parses Groww exchange-local candle timestamps as India Standard Time", () => {
  const expected = Date.UTC(2026, 11, 23, 9, 15, 0) - 330 * 60_000;
  assert.equal(parseGrowwExchangeTime("2026-12-23T09:15:00"), expected);
  assert.equal(parseGrowwExchangeTime("2026-12-23 09:15:00"), expected);
  assert.equal(parseGrowwExchangeTime("not-a-time"), null);
  assert.equal(parseGrowwExchangeTime("2026-02-30T09:15:00"), null);
});

test("normalizes Groww historical candle rows and sorts them chronologically", () => {
  const result = normalizeGrowwCandles({ candles: [
    ["2026-12-23T09:20:00", 101, 103, 100, 102, 1200],
    ["2026-12-23T09:15:00", 100, 102, 99, 101, 900]
  ] });
  assert.equal(result.accepted, true);
  assert.equal(result.candles.length, 2);
  assert.ok(result.candles[0].timestamp < result.candles[1].timestamp);
  assert.equal(result.candles[0].volume, 900);
});

test("rejects malformed, impossible and duplicate Groww candles", () => {
  assert.equal(normalizeGrowwCandles({ candles: [["bad", 1, 2, 1, 2, 10]] }).accepted, false);
  assert.equal(normalizeGrowwCandles({ candles: [["2026-12-23T09:15:00", 100, 99, 98, 101, 10]] }).reason, "GROWW_CANDLE_VALUES_INVALID");
  assert.equal(normalizeGrowwCandles({ candles: [
    ["2026-12-23T09:15:00", 100, 102, 99, 101, 10],
    ["2026-12-23T09:15:00", 101, 103, 100, 102, 10]
  ] }).reason, "GROWW_CANDLE_TIMESTAMPS_DUPLICATE");
});

test("normalizes NIFTY FNO contract metadata only when lot and tick sizes are valid", () => {
  const row = {
    exchange: "NSE", segment: "FNO", underlying_symbol: "NIFTY",
    instrument_type: "CE", trading_symbol: "NIFTY26DEC25000CE",
    groww_symbol: "NSE-NIFTY-24Dec26-25000-CE", exchange_token: "12345",
    expiry_date: "2026-12-24", strike_price: "25000", lot_size: "65", tick_size: "0.05"
  };
  const normalized = normalizeGrowwInstrument(row);
  assert.equal(normalized.side, "CE");
  assert.equal(normalized.lotSize, 65);
  assert.equal(normalized.tickSize, 0.05);
  assert.equal(normalizeGrowwInstrument({ ...row, lot_size: "0" }), null);
  assert.equal(normalizeGrowwInstrument({ ...row, underlying_symbol: "BANKNIFTY" }), null);
  assert.equal(normalizeGrowwInstrument({ ...row, expiry_date: "24-12-2026" }), null);
});
