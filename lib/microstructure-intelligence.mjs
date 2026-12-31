/**
 * Read-only microstructure feature extraction.
 * Produces descriptive features only; never predicts or routes orders.
 * Missing depth/candle data is reported as unavailable, never synthesized.
 */
const finitePositive = value =>
  (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
  Number.isFinite(Number(value)) && Number(value) > 0;

function validCandle(c) {
  return c && typeof c === "object" && !Array.isArray(c) &&
    finitePositive(c.timestamp) &&
    ["open","high","low","close"].every(k => finitePositive(c[k])) &&
    typeof c.volume === "number" && Number.isFinite(c.volume) && c.volume >= 0 &&
    Number(c.high) >= Math.max(Number(c.open), Number(c.close), Number(c.low)) &&
    Number(c.low) <= Math.min(Number(c.open), Number(c.close), Number(c.high));
}

export function analyzeMicroCandles(candles, { volumeLookback = 20 } = {}) {
  const unavailable = reason => ({ available: false, reason });
  if (!Array.isArray(candles) || !Number.isInteger(volumeLookback) ||
      volumeLookback < 3 || candles.length < volumeLookback + 1) {
    return unavailable("CANDLE_HISTORY_INSUFFICIENT");
  }
  if (!candles.every(validCandle)) return unavailable("CANDLE_FIELDS_INVALID");
  for (let i = 1; i < candles.length; i++) {
    if (Number(candles[i].timestamp) <= Number(candles[i - 1].timestamp)) {
      return unavailable("CANDLE_ORDER_INVALID");
    }
  }
  const last = candles.at(-1);
  const open = Number(last.open), high = Number(last.high), low = Number(last.low);
  const close = Number(last.close), range = high - low;
  if (!(range > 0)) return unavailable("LATEST_CANDLE_ZERO_RANGE");
  const body = Math.abs(close - open);
  const upperWick = high - Math.max(open, close);
  const lowerWick = Math.min(open, close) - low;
  const prior = candles.slice(-(volumeLookback + 1), -1);
  const averageVolume = prior.reduce((sum, c) => sum + c.volume, 0) / prior.length;
  const volumeRatio = averageVolume > 0 ? Number(last.volume) / averageVolume : null;
  const closeLocation = (close - low) / range;
  const result = {
    available: true,
    timestamp: Number(last.timestamp),
    direction: close > open ? "BULLISH" : close < open ? "BEARISH" : "DOJI",
    bodyToRange: body / range,
    upperWickToRange: upperWick / range,
    lowerWickToRange: lowerWick / range,
    closeLocation,
    volumeRatio,
    volumeExpansion: volumeRatio === null ? "UNAVAILABLE" :
      volumeRatio >= 1.5 ? "HIGH" : volumeRatio <= 0.7 ? "LOW" : "NORMAL",
    signals: []
  };
  if (closeLocation >= 0.8 && body / range >= 0.55) result.signals.push("STRONG_CLOSE_NEAR_HIGH");
  if (closeLocation <= 0.2 && body / range >= 0.55) result.signals.push("STRONG_CLOSE_NEAR_LOW");
  if (upperWick / range >= 0.45) result.signals.push("UPPER_WICK_REJECTION_CANDIDATE");
  if (lowerWick / range >= 0.45) result.signals.push("LOWER_WICK_REJECTION_CANDIDATE");
  if (volumeRatio !== null && volumeRatio >= 1.5) result.signals.push("RELATIVE_VOLUME_EXPANSION");
  return result;
}

export function analyzeOrderBook(depth, { levels = 5 } = {}) {
  const unavailable = reason => ({ available: false, reason });
  if (!depth || typeof depth !== "object" || Array.isArray(depth) ||
      !Array.isArray(depth.buy) || !Array.isArray(depth.sell) ||
      !Number.isInteger(levels) || levels < 1 || levels > 20) {
    return unavailable("ORDER_BOOK_DEPTH_UNAVAILABLE");
  }
  const normalize = rows => rows.slice(0, levels).map(row => ({
    price: Number(row?.price), quantity: Number(row?.quantity ?? row?.qty)
  }));
  const bids = normalize(depth.buy), asks = normalize(depth.sell);
  const valid = rows => rows.length > 0 && rows.every(x =>
    finitePositive(x.price) && finitePositive(x.quantity));
  if (!valid(bids) || !valid(asks)) return unavailable("ORDER_BOOK_LEVELS_INVALID");
  // Reject malformed provider ladders rather than aggregating reordered levels.
  if (bids.some((row, i) => i > 0 && row.price > bids[i - 1].price) ||
      asks.some((row, i) => i > 0 && row.price < asks[i - 1].price)) {
    return unavailable("ORDER_BOOK_LEVEL_ORDER_INVALID");
  }
  if (bids[0].price >= asks[0].price) return unavailable("ORDER_BOOK_CROSSED_OR_LOCKED");
  const bidQty = bids.reduce((sum, x) => sum + x.quantity, 0);
  const askQty = asks.reduce((sum, x) => sum + x.quantity, 0);
  const total = bidQty + askQty;
  if (!(total > 0)) return unavailable("ORDER_BOOK_ZERO_DEPTH");
  const imbalance = (bidQty - askQty) / total;
  return {
    available: true,
    levelsUsed: Math.min(levels, depth.buy.length, depth.sell.length),
    bestBid: bids[0].price,
    bestAsk: asks[0].price,
    spread: asks[0].price - bids[0].price,
    spreadPct: ((asks[0].price - bids[0].price) / ((asks[0].price + bids[0].price) / 2)) * 100,
    bidQuantity: bidQty,
    askQuantity: askQty,
    imbalance,
    pressure: imbalance >= 0.2 ? "BUY_SIDE_DOMINANT" :
      imbalance <= -0.2 ? "SELL_SIDE_DOMINANT" : "BALANCED"
  };
}


/**
 * Compares consecutive provider order-book snapshots.
 * Reports visible depth changes only; it does not infer executions or absorption.
 * Each snapshot: { timestamp, books: [{ symbol, available, bestBid, bestAsk, bidQuantity, askQuantity }] }.
 */
export function analyzeLiquiditySnapshots(snapshots, {
  nowMs = Date.now(), maxAgeMs = 45_000, maxGapMs = 30_000, minRelativeChange = 0.1
} = {}) {
  const unavailable = reason => ({ available: false, reason, evidence: "DEPTH_CHANGE_ONLY" });
  if (!Array.isArray(snapshots) || snapshots.length < 2 ||
      !Number.isSafeInteger(nowMs) || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0 ||
      !Number.isFinite(maxGapMs) || maxGapMs <= 0 ||
      !Number.isFinite(minRelativeChange) || minRelativeChange <= 0 || minRelativeChange >= 1) {
    return unavailable("LIQUIDITY_HISTORY_INSUFFICIENT_OR_OPTIONS_INVALID");
  }
  const rows = snapshots.slice(-5);
  if (rows.some(x => !x || !Number.isFinite(x.timestamp) || !Array.isArray(x.books))) {
    return unavailable("LIQUIDITY_SNAPSHOT_INVALID");
  }
  for (let i = 1; i < rows.length; i++) {
    const gap = rows[i].timestamp - rows[i - 1].timestamp;
    if (!(gap > 0)) return unavailable("LIQUIDITY_TIMESTAMP_ORDER_INVALID");
    if (gap > maxGapMs) return unavailable("LIQUIDITY_SNAPSHOT_GAP_TOO_LARGE");
  }
  const age = nowMs - rows.at(-1).timestamp;
  if (age < -1000 || age > maxAgeMs) return unavailable("LIQUIDITY_SNAPSHOT_STALE");
  const normalized = rows.map(snapshot => {
    const map = new Map();
    for (const book of snapshot.books) {
      if (!book || typeof book.symbol !== "string" || !book.symbol ||
          book.available !== true ||
          ![book.bestBid, book.bestAsk, book.bidQuantity, book.askQuantity].every(finitePositive) ||
          Number(book.bestBid) >= Number(book.bestAsk)) return null;
      map.set(book.symbol, {
        bestBid: Number(book.bestBid), bestAsk: Number(book.bestAsk),
        bidQuantity: Number(book.bidQuantity), askQuantity: Number(book.askQuantity)
      });
    }
    return map;
  });
  if (normalized.some(x => x === null)) return unavailable("LIQUIDITY_BOOK_DATA_INVALID");
  const latest = normalized.at(-1), previous = normalized.at(-2);
  const changes = [];
  for (const [symbol, current] of latest) {
    const prior = previous.get(symbol);
    if (!prior) continue;
    const bidChange = (current.bidQuantity - prior.bidQuantity) / prior.bidQuantity;
    const askChange = (current.askQuantity - prior.askQuantity) / prior.askQuantity;
    const spreadBefore = prior.bestAsk - prior.bestBid;
    const spreadAfter = current.bestAsk - current.bestBid;
    const direction = bidChange >= minRelativeChange && askChange <= -minRelativeChange
      ? "BID_LIQUIDITY_ADDED_ASK_REDUCED"
      : bidChange <= -minRelativeChange && askChange >= minRelativeChange
        ? "BID_LIQUIDITY_REDUCED_ASK_ADDED"
        : bidChange >= minRelativeChange ? "BID_LIQUIDITY_ADDED"
          : bidChange <= -minRelativeChange ? "BID_LIQUIDITY_REDUCED"
            : askChange >= minRelativeChange ? "ASK_LIQUIDITY_ADDED"
              : askChange <= -minRelativeChange ? "ASK_LIQUIDITY_REDUCED" : "NO_MATERIAL_DEPTH_SHIFT";
    let persistence = 0;
    for (let i = normalized.length - 1; i > 0; i--) {
      const a = normalized[i].get(symbol), b = normalized[i - 1].get(symbol);
      if (!a || !b) break;
      const bd = (a.bidQuantity - b.bidQuantity) / b.bidQuantity;
      const ad = (a.askQuantity - b.askQuantity) / b.askQuantity;
      const same = direction === "BID_LIQUIDITY_ADDED" ? bd >= minRelativeChange :
        direction === "BID_LIQUIDITY_REDUCED" ? bd <= -minRelativeChange :
        direction === "ASK_LIQUIDITY_ADDED" ? ad >= minRelativeChange :
        direction === "ASK_LIQUIDITY_REDUCED" ? ad <= -minRelativeChange :
        direction === "BID_LIQUIDITY_ADDED_ASK_REDUCED" ? bd >= minRelativeChange && ad <= -minRelativeChange :
        direction === "BID_LIQUIDITY_REDUCED_ASK_ADDED" ? bd <= -minRelativeChange && ad >= minRelativeChange :
        Math.abs(bd) < minRelativeChange && Math.abs(ad) < minRelativeChange;
      if (!same) break;
      persistence++;
    }
    changes.push({
      symbol, direction, bidQuantityChangePct: bidChange * 100,
      askQuantityChangePct: askChange * 100,
      spreadChange: spreadAfter - spreadBefore,
      persistenceSnapshots: persistence + 1
    });
  }
  if (!changes.length) return unavailable("LIQUIDITY_NO_MATCHING_CONTRACT_HISTORY");
  return {
    available: true, evidence: "DEPTH_CHANGE_ONLY",
    interpretation: "Displayed depth changes only; no trade-print confirmation, no absorption claim.",
    snapshotsUsed: rows.length, timestamp: rows.at(-1).timestamp, changes
  };
}


/**
 * Conservative NIFTY regime classification from verified OHLC candles.
 * ADX is calculated from 14-period directional movement; Bollinger width is
 * descriptive context only. Ambiguous ADX values remain UNCLEAR.
 */
export function analyzeMarketRegime(candles, { period = 14 } = {}) {
  const unavailable = reason => ({ available: false, regime: "UNCLEAR", reason });
  if (!Array.isArray(candles) || !Number.isInteger(period) || period !== 14 ||
      candles.length < period * 2 + 1) return unavailable("REGIME_HISTORY_INSUFFICIENT");
  if (!candles.every(validCandle)) return unavailable("REGIME_CANDLE_FIELDS_INVALID");
  for (let i = 1; i < candles.length; i++) {
    if (Number(candles[i].timestamp) <= Number(candles[i - 1].timestamp)) {
      return unavailable("REGIME_CANDLE_ORDER_INVALID");
    }
  }
  const rows = candles.slice(-(period * 2 + 1));
  const tr = [], plusDm = [], minusDm = [];
  for (let i = 1; i < rows.length; i++) {
    const cur = rows[i], prev = rows[i - 1];
    const up = Number(cur.high) - Number(prev.high);
    const down = Number(prev.low) - Number(cur.low);
    plusDm.push(up > down && up > 0 ? up : 0);
    minusDm.push(down > up && down > 0 ? down : 0);
    tr.push(Math.max(Number(cur.high) - Number(cur.low),
      Math.abs(Number(cur.high) - Number(prev.close)),
      Math.abs(Number(cur.low) - Number(prev.close))));
  }
  let smoothTr = tr.slice(0, period).reduce((a,b)=>a+b,0);
  let smoothPlus = plusDm.slice(0, period).reduce((a,b)=>a+b,0);
  let smoothMinus = minusDm.slice(0, period).reduce((a,b)=>a+b,0);
  const dx = [];
  let latestPlus = 0, latestMinus = 0;
  for (let i = period - 1; i < tr.length; i++) {
    if (i >= period) {
      smoothTr = smoothTr - smoothTr / period + tr[i];
      smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
      smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];
    }
    if (!(smoothTr > 0)) return unavailable("REGIME_ZERO_TRUE_RANGE");
    const pdi = 100 * smoothPlus / smoothTr;
    const mdi = 100 * smoothMinus / smoothTr;
    const total = pdi + mdi;
    dx.push(total > 0 ? 100 * Math.abs(pdi - mdi) / total : 0);
    latestPlus = pdi; latestMinus = mdi;
  }
  if (dx.length < period) return unavailable("REGIME_ADX_HISTORY_INSUFFICIENT");
  const adx = dx.slice(-period).reduce((a,b)=>a+b,0) / period;
  const closes = rows.slice(-20).map(c=>Number(c.close));
  const mean = closes.reduce((a,b)=>a+b,0) / closes.length;
  const variance = closes.reduce((sum,x)=>sum+(x-mean)**2,0) / closes.length;
  const bbWidthPct = mean > 0 ? (4 * Math.sqrt(variance) / mean) * 100 : null;
  const regime = adx >= 25
    ? latestPlus > latestMinus ? "TRENDING_UP" : latestMinus > latestPlus ? "TRENDING_DOWN" : "UNCLEAR"
    : adx <= 20 ? "SIDEWAYS" : "UNCLEAR";
  return {
    available: true, regime, method: "ADX14_DIRECTIONAL_MOVEMENT",
    adx14: Number(adx.toFixed(2)),
    plusDi14: Number(latestPlus.toFixed(2)),
    minusDi14: Number(latestMinus.toFixed(2)),
    bollingerWidthPct: Number.isFinite(bbWidthPct) ? Number(bbWidthPct.toFixed(3)) : null,
    candlesUsed: rows.length,
    note: "ADX regime thresholds: <=20 sideways, >=25 directional; 20-25 unclear. Bollinger width is context, not a trade trigger."
  };
}
