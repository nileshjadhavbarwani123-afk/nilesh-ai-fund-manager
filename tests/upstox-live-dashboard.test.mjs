import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("live dashboard refreshes timestamped spot and option quotes independently of candle indicators", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const start = html.indexOf('<script id="upstox-live-dashboard-refresh">');
  const end = html.indexOf("</script>", start);
  assert.ok(start >= 0 && end > start, "Upstox live dashboard refresh script exists");
  const script = html.slice(start, end);
  const quotesAt = script.indexOf("'/api/upstox/quotes'");
  const candlesAt = script.indexOf("'/api/upstox/nifty-paper-snapshot'");
  assert.ok(quotesAt >= 0 && candlesAt > quotesAt, "quotes are fetched before the candle-backed AI snapshot");
  assert.match(script, /providerEventTime/);
  assert.match(script, /latestMarketRegime=snapshot\.microstructure\?\.marketRegime\|\|null/);
  assert.match(script, /renderMicrostructure\(snapshot\.microstructure\)/);
  assert.match(script, /UPSTOX_LIVE_QUOTES_STALE/);
  assert.match(script, /LIVE QUOTES · CANDLES WAIT/);
  assert.match(script, /WAIT · CANDLE DATA/);
  const candleFailure = script.slice(script.indexOf("}catch(candleError){"), script.indexOf("}catch(error){", script.indexOf("}catch(candleError){")));
  assert.match(candleFailure, /set\('liveEma'/);
  assert.doesNotMatch(candleFailure, /set\('liveNiftySpot','—'\)/);
  assert.doesNotMatch(candleFailure, /set\('liveAtmCe','—'\)/);
  assert.doesNotMatch(candleFailure, /set\('liveAtmPe','—'\)/);
});

test("chart exposes verified interval and history-range selectors", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  for (const option of [
    '<option value="1">1 min</option>', '<option value="5" selected>5 min</option>',
    '<option value="10">10 min</option>', '<option value="15">15 min</option>',
    '<option value="30">30 min</option>', '<option value="60">1 hour</option>',
    '<option value="1D">1 day</option>', '<option value="1W" selected>1 week</option>',
    '<option value="1M">1 month</option>', '<option value="6M">6 months</option>',
    '<option value="1Y">1 year</option>', '<option value="5Y">5 years</option>'
  ]) assert.ok(html.includes(option), "missing chart selector option: " + option);
  const scriptStart = html.indexOf('<script id="upstox-live-dashboard-refresh">');
  const scriptEnd = html.indexOf("</script>", scriptStart);
  const script = html.slice(scriptStart, scriptEnd);
  assert.match(script, /api\('\/api\/upstox\/nifty-candles',\{interval,range\}\)/);
  assert.match(script, /body:body\?JSON\.stringify\(body\)/);
  assert.match(html, /candleInterval.*addEventListener\('change'/s);
  assert.match(html, /candleRange.*addEventListener\('change'/s);
});

test("candlestick renderer includes price scale, time labels and volume bars", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const start = html.indexOf("const renderLiveCandles=");
  const end = html.indexOf("const inSession=", start);
  const renderer = html.slice(start, end);
  assert.match(renderer, /maxVolume/);
  assert.match(renderer, /barHeight/);
  assert.match(renderer, /value\.toFixed\(2\)/);
  assert.match(renderer, /firstTime/);
  assert.match(renderer, /Vol '\+vol/);
});
