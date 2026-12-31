import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMarketRegime } from "../lib/microstructure-intelligence.mjs";

function candles(kind, count = 35) {
  return Array.from({length:count},(_,i)=>{
    const base = kind === "trend" ? 100 + i * 1.2 : 100 + (i % 2 ? 0.12 : -0.12);
    return {timestamp:1700000000000+i*60000,open:base,high:base+0.3,low:base-0.3,close:base+(kind==="trend"?0.18:(i%2?-.08:.08)),volume:1000};
  });
}
test("insufficient candle history fails closed",()=>{
  const result=analyzeMarketRegime(candles("trend",20));
  assert.equal(result.available,false);
  assert.equal(result.regime,"UNCLEAR");
});
test("strong directional OHLC history is classified as a trend",()=>{
  const result=analyzeMarketRegime(candles("trend"));
  assert.equal(result.available,true);
  assert.equal(result.regime,"TRENDING_UP");
  assert.ok(result.adx14>=25);
});
test("low directional movement is classified as sideways",()=>{
  const result=analyzeMarketRegime(candles("sideways"));
  assert.equal(result.available,true);
  assert.equal(result.regime,"SIDEWAYS");
  assert.ok(result.adx14<=20);
});
test("invalid candle ordering fails closed",()=>{
  const rows=candles("trend");
  rows[5].timestamp=rows[4].timestamp;
  assert.equal(analyzeMarketRegime(rows).reason,"REGIME_CANDLE_ORDER_INVALID");
});
