/**
 * Synthetic market-data adapter for offline/demo validation only.
 * Never represents exchange data and never authorizes trading decisions.
 */
export const DEMO_DATA_SOURCE = "SYNTHETIC_DEMO";

export function buildDemoMarketInput({
  nowMs = Date.now(),
  underlyingLtp = 25000,
  direction = "BULLISH",
  optionType = direction === "BEARISH" ? "PE" : "CE",
  optionPremium = 100
} = {}) {
  if (!Number.isFinite(nowMs) || nowMs <= 0 ||
      !Number.isFinite(underlyingLtp) || underlyingLtp <= 0 ||
      !Number.isFinite(optionPremium) || optionPremium <= 0 ||
      !["BULLISH", "BEARISH", "SIDEWAYS"].includes(direction) ||
      !["CE", "PE"].includes(optionType)) {
    throw new TypeError("DEMO_INPUT_INVALID");
  }
  const step = direction === "BULLISH" ? 2 : direction === "BEARISH" ? -2 : 0;
  const candles = Array.from({ length: 30 }, (_, index) => {
    const close = underlyingLtp - step * (29 - index);
    const open = close - step * 0.35;
    return {
      timestamp: nowMs - (29 - index) * 60000,
      open, high: Math.max(open, close) + 1,
      low: Math.min(open, close) - 1,
      close, volume: 1000 + index * 10
    };
  });
  const strike = Math.round(underlyingLtp / 50) * 50;
  const expiry = new Date(nowMs).toISOString().slice(0, 10).replaceAll("-", "");
  const symbol = `NSE_NIFTY${expiry}${strike}${optionType}`;
  return {
    dataSource: DEMO_DATA_SOURCE,
    sourceVerified: false,
    strategyEligible: false,
    underlyingQuote: { ltp: underlyingLtp, last_trade_time: nowMs },
    candles,
    optionQuote: {
      symbol, bid: optionPremium - 0.5,
      ask: optionPremium + 0.5, last_price: optionPremium,
      last_trade_time: nowMs
    },
    // One synthetic unit, not an exchange contract specification.
    contract: { symbol, lotSize: 1, tickSize: 0.05 }
  };
}
