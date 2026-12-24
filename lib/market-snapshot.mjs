/**
 * Read-only NIFTY snapshot assembler. Pure and deterministic apart from the
 * injected nowMs clock. It never fetches data or places orders.
 */
const finitePositive = value =>
  (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
  Number.isFinite(Number(value)) && Number(value) > 0;

const epochMs = value => {
  // Reject booleans, null, empty strings and implicit coercions. Provider event
  // timestamps must be explicit numeric milliseconds or non-empty numeric text.
  if (!(typeof value === "number" ||
        (typeof value === "string" && value.trim() !== ""))) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  // Provider event timestamps in this app contract are milliseconds.
  return n;
};

const validCandle = candle =>
  candle && typeof candle === "object" && !Array.isArray(candle) &&
  epochMs(candle.timestamp) !== null &&
  ["open", "high", "low", "close", "volume"].every(k => finitePositive(candle[k])) &&
  Number(candle.high) >= Math.max(Number(candle.open), Number(candle.close), Number(candle.low)) &&
  Number(candle.low) <= Math.min(Number(candle.open), Number(candle.close), Number(candle.high));

export function calculateEma(values, period) {
  if (!Array.isArray(values) || !Number.isInteger(period) || period < 1 || values.length < period ||
      !values.every(finitePositive)) return null;
  const alpha = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((a, b) => a + Number(b), 0) / period;
  for (const value of values.slice(period)) ema = Number(value) * alpha + ema * (1 - alpha);
  return ema;
}

export function calculateVwap(candles) {
  if (!Array.isArray(candles) || !candles.length || !candles.every(validCandle)) return null;
  const volume = candles.reduce((sum, c) => sum + Number(c.volume), 0);
  if (!(volume > 0)) return null;
  const weighted = candles.reduce((sum, c) =>
    sum + ((Number(c.high) + Number(c.low) + Number(c.close)) / 3) * Number(c.volume), 0);
  return weighted / volume;
}

export function calculateRsi(closes, period = 14) {
  if (!Array.isArray(closes) || !Number.isInteger(period) || period < 1 ||
      closes.length < period + 1 || !closes.every(finitePositive)) return null;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const change = Number(closes[i]) - Number(closes[i - 1]);
    if (change > 0) gains += change;
    else losses -= change;
  }
  let avgGain = gains / period, avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const change = Number(closes[i]) - Number(closes[i - 1]);
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  if (avgGain === 0) return 0;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

/**
 * Inputs are normalized provider records:
 * { underlyingQuote:{ltp,last_trade_time}, candles:[{timestamp,open,high,low,close,volume}],
 *   optionQuote:{symbol,bid,ask,last_price,last_trade_time},
 *   contract:{symbol,lotSize,tickSize} }
 */
export function buildNiftySnapshot(input, { nowMs = Date.now(), maxAgeMs = 5000 } = {}) {
  const wait = reason => ({ accepted: false, status: "WAIT", reason, strategyEligible: false, orderRouting: "DISABLED" });
  if (!input || typeof input !== "object" || Array.isArray(input)) return wait("INPUT_MISSING");
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs) || nowMs <= 0 ||
      typeof maxAgeMs !== "number" || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0) {
    return wait("SNAPSHOT_VALIDATION_CONFIG_INVALID");
  }
  const uq = input.underlyingQuote, oq = input.optionQuote, contract = input.contract;
  if (!uq || !oq || !contract || !Array.isArray(input.candles)) return wait("PROVIDER_DATA_MISSING");

  const underlyingTime = epochMs(uq.last_trade_time);
  const optionTime = epochMs(oq.last_trade_time);
  if (!finitePositive(uq.ltp) || !finitePositive(oq.bid) || !finitePositive(oq.ask) ||
      !finitePositive(oq.last_price) || !underlyingTime || !optionTime) return wait("QUOTE_FIELDS_INVALID");
  const underlyingAge = nowMs - underlyingTime, optionAge = nowMs - optionTime;
  if ([underlyingAge, optionAge].some(age => age < -1000 || age > maxAgeMs)) return wait("QUOTE_STALE_OR_FUTURE");
  if (oq.bid > oq.ask) return wait("OPTION_BID_ASK_CROSSED");
  const mid = (Number(oq.bid) + Number(oq.ask)) / 2;
  const spreadPct = mid > 0 ? (Number(oq.ask) - Number(oq.bid)) / mid * 100 : Infinity;
  if (!Number.isFinite(spreadPct) || spreadPct > 5) return wait("OPTION_SPREAD_TOO_WIDE");
  if (typeof oq.symbol !== "string" || !/^NSE_NIFTY[A-Z0-9]{5,20}(CE|PE)$/.test(oq.symbol) ||
      contract.symbol !== oq.symbol) return wait("OPTION_CONTRACT_MISMATCH");
  if (!finitePositive(contract.lotSize) || !Number.isInteger(Number(contract.lotSize)) ||
      !finitePositive(contract.tickSize)) return wait("CONTRACT_REFERENCE_INVALID");

  const candles = input.candles;
  if (candles.length < 22 || !candles.every(validCandle)) return wait("CANDLE_HISTORY_INVALID");
  const times = candles.map(c => Number(c.timestamp));
  if (times.some((t, i) => i && t <= times[i - 1])) return wait("CANDLE_ORDER_INVALID");
  if (times[times.length - 1] > nowMs + 1000) return wait("CANDLE_TIMESTAMP_IN_FUTURE");
  const closes = candles.map(c => Number(c.close));
  const ema9 = calculateEma(closes, 9);
  const ema21 = calculateEma(closes, 21);
  const vwap = calculateVwap(candles);
  const rsi = calculateRsi(closes, 14);
  const momentum = closes[closes.length - 1] - closes[closes.length - 2];
  if (![ema9, ema21, vwap, rsi, momentum].every(Number.isFinite)) return wait("INDICATOR_CALCULATION_FAILED");

  return {
    accepted: true, status: "READY", underlying: "NIFTY",
    tsInMillis: Math.min(underlyingTime, optionTime),
    underlyingLtp: Number(uq.ltp),
    indicators: { ema9, ema21, vwap, rsi, momentum },
    option: {
      type: oq.symbol.endsWith("CE") ? "CE" : "PE",
      symbol: oq.symbol, bid: Number(oq.bid), ask: Number(oq.ask),
      lastPrice: Number(oq.last_price), lotSize: Number(contract.lotSize),
      tickSize: Number(contract.tickSize), spreadPct
    },
    sourceVerified: input.sourceVerified !== false, strategyEligible: false, orderRouting: "DISABLED"
  };
}
