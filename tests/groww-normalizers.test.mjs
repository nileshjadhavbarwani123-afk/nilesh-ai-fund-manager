import test from "node:test";
import assert from "node:assert/strict";
import {
  parseGrowwExchangeTime, normalizeGrowwCandles, normalizeGrowwInstrument,
  parseCsvRecord, parseGrowwInstrumentCsv
} from "../lib/groww-normalizers.mjs";

test("parses Groww historical candle epoch seconds as milliseconds", () => {
  assert.equal(parseGrowwExchangeTime(1798017300), 1798017300000);
});

test("parses exchange-local timestamp strings explicitly as IST", () => {
  const expected = Date.UTC(2026, 11, 23, 9, 15, 0) - 330 * 60_000;
  assert.equal(parseGrowwExchangeTime("2026-12-23T09:15:00"), expected);
  assert.equal(parseGrowwExchangeTime("2026-12-23 09:15:00"), expected);
  assert.equal(parseGrowwExchangeTime("not-a-time"), null);
  assert.equal(parseGrowwExchangeTime("2026-02-30T09:15:00"), null);
});

test("normalizes Groww historical candle rows and sorts them chronologically", () => {
  const result = normalizeGrowwCandles({ candles: [
    [1798017600, 101, 103, 100, 102, 1200],
    [1798017300, 100, 102, 99, 101, 900]
  ] });
  assert.equal(result.accepted, true);
  assert.equal(result.candles.length, 2);
  assert.ok(result.candles[0].timestamp < result.candles[1].timestamp);
  assert.equal(result.candles[0].volume, 900);
});

test("rejects malformed, impossible and duplicate Groww candles", () => {
  assert.equal(normalizeGrowwCandles({ candles: [["bad", 1, 2, 1, 2, 10]] }).accepted, false);
  assert.equal(normalizeGrowwCandles({ candles: [[1798017300, 100, 99, 98, 101, 10]] }).reason, "GROWW_CANDLE_VALUES_INVALID");
  assert.equal(normalizeGrowwCandles({ candles: [
    [1798017300, 100, 102, 99, 101, 10], [1798017300, 101, 103, 100, 102, 10]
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

test("parses quoted Groww instrument CSV fields and filters to NIFTY FNO options", () => {
  assert.deepEqual(parseCsvRecord('NSE,OPT,"NIFTY, DEC",CE'), ["NSE", "OPT", "NIFTY, DEC", "CE"]);
  const csv = [
    "exchange,trading_symbol,groww_symbol,instrument_type,segment,underlying_symbol,expiry_date,strike_price,lot_size,tick_size,exchange_token",
    'NSE,NIFTY,NSE-NIFTY,INDEX,CASH,, ,0,1,0.05,100',
    'NSE,NIFTY26DEC25000CE,NSE-NIFTY-24Dec26-25000-CE,CE,FNO,NIFTY,2026-12-24,25000,65,0.05,12345',
    'NSE,RELIANCE,NSE-RELIANCE,EQ,CASH,, ,0,1,0.05,999'
  ].join("\n");
  const result = parseGrowwInstrumentCsv(csv);
  assert.equal(result.accepted, true);
  assert.equal(result.contracts.length, 1);
  assert.equal(result.underlying.growwSymbol, "NSE-NIFTY");
  assert.equal(result.contracts[0].growwSymbol, "NSE-NIFTY-24Dec26-25000-CE");
  assert.equal(parseGrowwInstrumentCsv("wrong,headers\n").reason, "GROWW_INSTRUMENT_CSV_SCHEMA_INVALID");
});
