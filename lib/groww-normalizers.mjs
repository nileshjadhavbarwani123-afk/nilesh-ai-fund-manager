/** Parse one CSV record with quoted fields and escaped quotes. */
export function parseCsvRecord(line) {
  const fields = [];
  let field = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === "," && !quoted) { fields.push(field); field = ""; }
    else field += ch;
  }
  if (quoted) return null;
  fields.push(field);
  return fields;
}

export function parseGrowwInstrumentCsv(csv) {
  if (typeof csv !== "string" || !csv.trim()) return { accepted: false, reason: "GROWW_INSTRUMENT_CSV_EMPTY", contracts: [] };
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter(line => line.trim());
  const headers = parseCsvRecord(lines.shift() || "");
  const required = ["exchange","trading_symbol","groww_symbol","instrument_type","segment","underlying_symbol","expiry_date","strike_price","lot_size","tick_size"];
  if (!headers || required.some(name => !headers.includes(name))) return { accepted: false, reason: "GROWW_INSTRUMENT_CSV_SCHEMA_INVALID", contracts: [] };
  const contracts = [];
  let underlying = null;
  for (const line of lines) {
    const values = parseCsvRecord(line);
    if (!values || values.length !== headers.length) continue;
    const row = Object.fromEntries(headers.map((header, index) => [header, values[index]]));
    const contract = normalizeGrowwInstrument(row);
    if (contract) contracts.push(contract);
    if (row.exchange === "NSE" && row.segment === "CASH" &&
        (row.trading_symbol === "NIFTY" || row.groww_symbol === "NSE-NIFTY")) {
      if (row.groww_symbol && row.trading_symbol) {
        underlying = { exchange: "NSE", segment: "CASH", tradingSymbol: row.trading_symbol, growwSymbol: row.groww_symbol };
      }
    }
  }
  const accepted = contracts.length > 0 && Boolean(underlying);
  return { accepted, reason: accepted ? null : (!underlying ? "NIFTY_UNDERLYING_INSTRUMENT_NOT_FOUND" : "NIFTY_OPTION_CONTRACTS_NOT_FOUND"), contracts, underlying };
}

/** Groww candle timestamps are epoch seconds; normalize to epoch milliseconds. */
export function parseGrowwExchangeTime(value) {
  if (Number.isSafeInteger(value) && value > 0) return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value !== "string") return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const [year, month, day, hour, minute, second] = [y, mo, d, h, mi, s].map(Number);
  const utc = Date.UTC(year, month - 1, day, hour, minute, second) - 330 * 60_000;
  const check = new Date(utc + 330 * 60_000);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day ||
      check.getUTCHours() !== hour || check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second) return null;
  return utc;
}

export function normalizeGrowwCandles(payload) {
  if (!payload || !Array.isArray(payload.candles)) return { accepted: false, reason: "GROWW_CANDLE_PAYLOAD_INVALID", candles: [] };
  const candles = [];
  for (const row of payload.candles) {
    if (!Array.isArray(row) || row.length < 6) return { accepted: false, reason: "GROWW_CANDLE_ROW_INVALID", candles: [] };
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
  if (candles.some((c, i) => i > 0 && c.timestamp <= candles[i - 1].timestamp)) return { accepted: false, reason: "GROWW_CANDLE_TIMESTAMPS_DUPLICATE", candles: [] };
  return { accepted: candles.length > 0, reason: candles.length ? null : "GROWW_CANDLE_HISTORY_EMPTY", candles };
}

export function normalizeGrowwInstrument(row) {
  if (!row || row.exchange !== "NSE" || row.segment !== "FNO" || row.underlying_symbol !== "NIFTY" ||
      !["CE", "PE"].includes(row.instrument_type)) return null;
  const strike = Number(row.strike_price), lotSize = Number(row.lot_size), tickSize = Number(row.tick_size);
  if (!row.trading_symbol || !row.groww_symbol || !/^\d{4}-\d{2}-\d{2}$/.test(row.expiry_date || "") ||
      !Number.isFinite(strike) || strike <= 0 || !Number.isInteger(lotSize) || lotSize <= 0 ||
      !Number.isFinite(tickSize) || tickSize <= 0) return null;
  return { exchange: "NSE", segment: "FNO", underlying: "NIFTY", tradingSymbol: row.trading_symbol,
    growwSymbol: row.groww_symbol, exchangeToken: String(row.exchange_token || ""),
    side: row.instrument_type, strike, expiry: row.expiry_date, lotSize, tickSize };
}
