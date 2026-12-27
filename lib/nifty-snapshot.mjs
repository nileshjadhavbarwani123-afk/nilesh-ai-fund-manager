const finitePositive = value => Number.isFinite(Number(value)) && Number(value) > 0;
const validEventTime = (value, now, limit) =>
  Number.isSafeInteger(value) && value > 0 && value <= now + 1000 && now - value >= -1000 && now - value <= limit;

const ema = (values, period) => {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let result = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  for (const value of values.slice(period)) result = value * k + result * (1 - k);
  return result;
};

const rsi = (values, period = 14) => {
  if (values.length <= period) return null;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];
    if (change > 0) gains += change; else losses -= change;
  }
  let avgGain = gains / period, avgLoss = losses / period;
  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
};

export function assembleNiftySnapshot({ underlyingQuote, candles, optionContract, optionQuote, providerVerification, now = Date.now() }) {
  const reject = reason => ({ accepted: false, reason, strategyEligible: false, orderRouting: "DISABLED" });
  if (!Number.isSafeInteger(now) || now <= 0) return reject("INVALID_ASSEMBLY_CLOCK");
  if (!underlyingQuote || !finitePositive(underlyingQuote.ltp) ||
      !validEventTime(underlyingQuote.providerEventTime, now, 5000)) return reject("STALE_OR_INVALID_UNDERLYING_QUOTE");
  if (!Array.isArray(candles) || candles.length < 22) return reject("INSUFFICIENT_HISTORICAL_CANDLES");
  const ordered = [...candles].sort((a, b) => a.timestamp - b.timestamp);
  if (ordered.some((c, i) => !Number.isSafeInteger(c.timestamp) || !finitePositive(c.close) ||
      !Number.isFinite(Number(c.high)) || !Number.isFinite(Number(c.low)) ||
      Number(c.high) < Number(c.low) || !Number.isFinite(Number(c.volume)) || Number(c.volume) < 0 ||
      (i > 0 && c.timestamp <= ordered[i - 1].timestamp))) return reject("INVALID_HISTORICAL_CANDLES");
  const closes = ordered.map(c => Number(c.close));
  const ema9 = ema(closes, 9), ema21 = ema(closes, 21), rsi14 = rsi(closes, 14);
  const volume = ordered.reduce((sum, c) => sum + Number(c.volume), 0);
  if (!(volume > 0)) return reject("INVALID_CANDLE_VOLUME");
  const vwap = ordered.reduce((sum, c) =>
    sum + ((Number(c.high) + Number(c.low) + Number(c.close)) / 3) * Number(c.volume), 0) / volume;
  const momentum = closes.at(-1) - closes.at(-2);
  if (![ema9, ema21, rsi14, vwap, momentum].every(Number.isFinite)) return reject("INDICATOR_CALCULATION_FAILED");
  if (!optionContract || typeof optionContract.exchangeSymbol !== "string" ||
      !/^NSE_NIFTY[A-Z0-9]{5,20}(CE|PE)$/.test(optionContract.exchangeSymbol) ||
      !["CE", "PE"].includes(optionContract.side) ||
      !optionContract.exchangeSymbol.endsWith(optionContract.side) ||
      !finitePositive(optionContract.strike) ||
      !finitePositive(optionContract.lotSize) || !Number.isInteger(Number(optionContract.lotSize)) ||
      !finitePositive(optionContract.tickSize)) {
    return reject("INVALID_NIFTY_CONTRACT_REFERENCE");
  }
  if (!optionQuote || !validEventTime(optionQuote.providerEventTime, now, 3000) ||
      ![optionQuote.bid, optionQuote.ask, optionQuote.lastPrice].every(finitePositive) ||
      Number(optionQuote.bid) > Number(optionQuote.ask) ||
      (optionQuote.volume !== undefined && (!Number.isFinite(Number(optionQuote.volume)) || Number(optionQuote.volume) < 0)) ||
      (optionQuote.openInterest !== undefined && (!Number.isFinite(Number(optionQuote.openInterest)) || Number(optionQuote.openInterest) < 0))) return reject("STALE_OR_INVALID_OPTION_QUOTE");
  const mid = (Number(optionQuote.bid) + Number(optionQuote.ask)) / 2;
  const spreadPct = ((Number(optionQuote.ask) - Number(optionQuote.bid)) / mid) * 100;
  if (!Number.isFinite(spreadPct) || spreadPct > 5) return reject("OPTION_SPREAD_TOO_WIDE");
  const providerVerified = ["groww", "upstox"].includes(providerVerification?.provider) &&
    providerVerification?.authenticated === true &&
    providerVerification?.liveDataEntitled === true;
  return {
    accepted: true,
    // Provider verification is not strategy authorization. Keep the entry gate closed.
    strategyEligible: false,
    orderRouting: "DISABLED",
    snapshot: {
      type: "market_snapshot",
      underlying: "NIFTY",
      source: providerVerified ? `${providerVerification.provider}_provider_adapter` : "unverified_normalized_input",
      sourceVerified: providerVerified,
      orderRouting: "DISABLED",
      tsInMillis: underlyingQuote.providerEventTime,
      ltp: Number(underlyingQuote.ltp),
      ema9, ema21, vwap, rsi: rsi14, momentum,
      options: [{
        symbol: optionContract.exchangeSymbol,
        side: optionContract.side,
        strike: Number(optionContract.strike),
        lotSize: Number(optionContract.lotSize),
        tickSize: Number(optionContract.tickSize),
        bid: Number(optionQuote.bid),
        ask: Number(optionQuote.ask),
        ltp: Number(optionQuote.lastPrice),
        volume: Number(optionQuote.volume || 0),
        openInterest: Number(optionQuote.openInterest || 0),
        providerEventTime: optionQuote.providerEventTime,
        spreadPct
      }]
    }
  };
}
