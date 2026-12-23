const finite = value => Number.isFinite(Number(value));

/**
 * Groww historical candle timestamps are documented as exchange-local
 * yyyy-MM-ddTHH:mm:ss strings. Convert them to epoch milliseconds in IST,
 * rather than relying on the Render host timezone.
 */
export function parseGrowwExchangeTime(value) {
  if (Number.isSafeInteger(value) && value > 0) {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value !== "string") return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const parts = [y, mo, d, h, mi, s].map(Number);
  const [year, month, day, hour, minute, second] = parts;
  const utc = Date.UTC(year, month - 1, day, hour, minute, second) - 330 * 60_000;
  const check = new Date(utc + 330 * 60_000);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day || check.getUTCHours() !== hour ||
      check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second) return null;
  return utc;
}

export function normalizeGrowwCandles(payload) {
  if (!payload || !Array.isArray(payload.candles)) {
    return { accepted: false, reason: "GROWW_CANDLE_PAYLOAD_INVALID", candles: [] };
  }
  const candles = [];
  for (const row of payload.candles) {
    if (!Array.isArray(row) || row.length < 6) {
      return { accepted: false, reason: "GROWW_CANDLE_ROW_INVALID", candles: [] };
    }
    const timestamp = parseGrowwExchangeTime(row[0]);
    const [open, high, low, close, volume] = row.slice(1, 6).map(Number);
    if (!timestamp || ![open, high, low, close, volume].every(Number.isFinite) ||
        Math.min(open, high, low, close) <= 0 || high < low ||
        high < Math.max(open, close) || low > Math.min(open, close) || volume < 0) {
      return { accepted: false, reason: "GROWW_CANDLE_VALUES_INVALID", candles: [] };
    }
    candles.push({ timestamp, open, high, low, close, volume });
  }
  candles.sort((a, b) => a.timestamp - b.timestamp);
  if (candles.some((c, i) => i > 0 && c.timestamp <= candles[i - 1].timestamp)) {
    return { accepted: false, reason: "GROWW_CANDLE_TIMESTAMPS_DUPLICATE", candles: [] };
  }
  return { accepted: candles.length > 0, reason: candles.length ? null : "GROWW_CANDLE_HISTORY_EMPTY", candles };
}

/** Select current NIFTY option contract metadata from Groww's instrument CSV rows. */
export function normalizeGrowwInstrument(row) {
  if (!row || row.exchange !== "NSE" || row.segment !== "FNO" ||
      row.underlying_symbol !== "NIFTY" || !["CE", "PE"].includes(row.instrument_type)) return null;
  const strike = Number(row.strike_price);
  const lotSize = Number(row.lot_size);
  const tickSize = Number(row.tick_size);
  if (!row.trading_symbol || !row.groww_symbol || !/^\d{4}-\d{2}-\d{2}$/.test(row.expiry_date || "") ||
      !Number.isFinite(strike) || strike <= 0 || !Number.isInteger(lotSize) || lotSize <= 0 ||
      !Number.isFinite(tickSize) || tickSize <= 0) return null;
  return {
    exchange: "NSE", segment: "FNO", underlying: "NIFTY",
    tradingSymbol: row.trading_symbol, growwSymbol: row.groww_symbol,
    exchangeToken: String(row.exchange_token || ""),
    side: row.instrument_type, strike, expiry: row.expiry_date, lotSize, tickSize
  };
}
