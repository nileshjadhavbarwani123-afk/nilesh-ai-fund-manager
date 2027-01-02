import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("live NIFTY candle chart polls independently and prevents overlapping requests", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const start = html.indexOf('<script id="upstox-live-dashboard-refresh">');
  const end = html.indexOf("</script>", start);
  assert.ok(start >= 0 && end > start, "live dashboard script exists");
  const script = html.slice(start, end);
  assert.match(script, /let expiry='',busy=false,candleBusy=false,lockedStrike=null/);
  assert.match(script, /async function refreshCandles\(\)\{\s*if\(candleBusy\)return;\s*candleBusy=true;/);
  assert.match(script, /finally\{candleBusy=false;\}/);
  assert.match(script, /setInterval\(refreshCandles,15000\)/);
  assert.match(script, /visibilitychange'.*refreshCandles\(\)/s);
  assert.doesNotMatch(script, /busy=true;\s*refreshCandles\(\)/);
});

test("live candle selector changes immediately request the selected timeframe", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const start = html.indexOf('<script id="upstox-live-dashboard-refresh">');
  const end = html.indexOf("</script>", start);
  const script = html.slice(start, end);
  assert.match(script, /candleInterval,candleRange/);
  assert.match(script, /addEventListener\('change',\(\)=>refreshCandles\(\)\)/);
  assert.match(script, /refreshCandles\(\);\s*\/\/ Initial verified history load/);
});


test("live candle endpoint receives interval and range as JSON payload", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const start = html.indexOf('<script id="upstox-live-dashboard-refresh">');
  const end = html.indexOf("</script>", start);
  const script = html.slice(start, end);
  assert.match(script, /api\('\/api\/upstox\/nifty-candles',\{interval,range\}\)/);
  assert.doesNotMatch(script, /api\('\/api\/upstox\/nifty-candles',\{method:'POST'/);
});

test("chart clearly distinguishes 15-second data refresh from one-minute candle size", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="candleRefreshInfo"[^>]*>DATA REFRESH · 15s · MIN CANDLE · 1m</);
});
