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
  assert.match(script, /UPSTOX_LIVE_QUOTES_STALE/);
  assert.match(script, /LIVE QUOTES · CANDLES WAIT/);
  assert.match(script, /WAIT · CANDLE DATA/);
  const candleFailure = script.slice(script.indexOf("}catch(candleError){"), script.indexOf("}catch(error){", script.indexOf("}catch(candleError){")));
  assert.match(candleFailure, /set\('liveEma'/);
  assert.doesNotMatch(candleFailure, /set\('liveNiftySpot','—'\)/);
  assert.doesNotMatch(candleFailure, /set\('liveAtmCe','—'\)/);
  assert.doesNotMatch(candleFailure, /set\('liveAtmPe','—'\)/);
});
