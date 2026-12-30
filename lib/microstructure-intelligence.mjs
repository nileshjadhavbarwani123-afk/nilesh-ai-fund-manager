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
