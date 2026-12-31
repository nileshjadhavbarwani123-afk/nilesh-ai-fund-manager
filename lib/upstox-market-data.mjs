const API = "https://api.upstox.com";

const fail = (code, status = 502) => Object.assign(new Error(code), { status });

export function normalizeUpstoxTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    // Upstox quote timestamps are milliseconds; reject implausible seconds rather than guessing.
    return Number.isSafeInteger(value) && value >= 1_000_000_000_000 ? value : null;
  }
  if (typeof value === "string" && value.trim()) {
    if (/^\d{13}$/.test(value.trim())) return normalizeUpstoxTimestamp(Number(value.trim()));
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function unwrapUpstoxPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw fail("UPSTOX_INVALID_RESPONSE");
  if (payload.status && payload.status !== "success") throw fail("UPSTOX_PROVIDER_REJECTED");
  if (!payload.data || typeof payload.data !== "object") throw fail("UPSTOX_DATA_MISSING");
  return payload.data;
}

export function findUpstoxQuote(data, instrumentKey) {
  if (!data || typeof data !== "object" || Array.isArray(data) || typeof instrumentKey !== "string") return null;
  // Upstox documents response keys as EXCHANGE:TRADING_SYMBOL, not the
  // requested NSE_FO|instrument key. Prefer the row's instrument_token identity.
  const direct = data[instrumentKey] ?? data[instrumentKey.replace("|", ":")];
  if (direct && typeof direct === "object") return direct;
  return Object.values(data).find(row => row && typeof row === "object" &&
    (row.instrument_token === instrumentKey || row.instrument_key === instrumentKey)) ?? null;
}

export function normalizeUpstoxQuote(row, { requireDepth = true } = {}) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const lastPrice = Number(row.last_price);
  // Upstox quote payloads may expose the exchange event time as
  // exchange_timestamp or last_trade_time instead of timestamp.
  const eventTime = normalizeUpstoxTimestamp(
    row.exchange_timestamp ?? row.timestamp ?? row.last_trade_time
  );
  const depth = row.depth || {};
  const buy = Array.isArray(depth.buy) ? depth.buy[0] : null;
  const sell = Array.isArray(depth.sell) ? depth.sell[0] : null;
  const bid = Number(buy?.price);
  const ask = Number(sell?.price);
  if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !eventTime) return null;
  if (requireDepth && (!Number.isFinite(bid) || bid <= 0 ||
      !Number.isFinite(ask) || ask < bid)) return null;
  return {
    ltp: lastPrice,
    ...(requireDepth ? { bid, ask } : {}),
    volume: Number(row.volume ?? 0),
    oi: Number(row.oi ?? 0),
    providerEventTime: eventTime
  };
}

/**
 * Read-only Upstox Analytics Token client. It never places or modifies orders.
 * Tokens are supplied by the server environment and are never included in errors.
 */
export function createUpstoxMarketDataClient({ token, fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  if (typeof token !== "string" || !token.trim()) throw fail("UPSTOX_TOKEN_NOT_CONFIGURED", 503);
  if (typeof fetchImpl !== "function") throw fail("UPSTOX_FETCH_UNAVAILABLE", 503);

  async function request(path, params = {}) {
    const url = new URL(path, API);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    let response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `Bearer ${token.trim()}` },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error"
      });
    } catch {
      throw fail("UPSTOX_NETWORK_ERROR", 503);
    }
    const payload = await response.json().catch(() => null);
    if (response.status === 401 || response.status === 403) throw fail("UPSTOX_AUTH_OR_PERMISSION_FAILED", 503);
    if (!response.ok) throw fail("UPSTOX_PROVIDER_ERROR", 502);
    return unwrapUpstoxPayload(payload);
  }

  return Object.freeze({
    getOptionContracts: ({ instrumentKey = "NSE_INDEX|Nifty 50" } = {}) =>
      request("/v2/option/contract", { instrument_key: instrumentKey }),
    getOptionChain: ({ expiry, instrumentKey = "NSE_INDEX|Nifty 50" } = {}) => {
      if (typeof expiry !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) {
        throw fail("UPSTOX_EXPIRY_INVALID", 400);
      }
      return request("/v2/option/chain", { instrument_key: instrumentKey, expiry_date: expiry });
    },
    getFullQuotes: ({ instrumentKeys } = {}) => {
      if (!Array.isArray(instrumentKeys) || instrumentKeys.length < 1 || instrumentKeys.length > 500 ||
          instrumentKeys.some(key => typeof key !== "string" || !key.trim())) {
        throw fail("UPSTOX_INSTRUMENT_KEYS_INVALID", 400);
      }
      return request("/v2/market-quote/quotes", { instrument_key: instrumentKeys.join(",") });
    },
    getIntradayCandles: async ({ instrumentKey = "NSE_INDEX|Nifty 50", toDate, fromDate, unit = "minutes", interval = 5, includeIntraday = true } = {}) => {
      const validUnits = ["minutes", "hours", "days", "weeks", "months"];
      const maxInterval = unit === "minutes" ? 300 : unit === "hours" ? 5 : 1;
      if (typeof instrumentKey !== "string" || !instrumentKey.trim() ||
          !validUnits.includes(unit) || !Number.isInteger(Number(interval)) ||
          Number(interval) < 1 || Number(interval) > maxInterval ||
          (toDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) ||
          (fromDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) ||
          (toDate && fromDate && fromDate > toDate) ||
          (includeIntraday && !["minutes", "hours", "days"].includes(unit))) {
        throw fail("UPSTOX_CANDLE_REQUEST_INVALID", 400);
      }
      const encodedKey = encodeURIComponent(instrumentKey);
      const historicalPath = `/v3/historical-candle/${encodedKey}/${unit}/${interval}/${toDate}${fromDate ? `/${fromDate}` : ""}`;
      const [historical, intraday] = await Promise.all([
        toDate ? request(historicalPath) : Promise.resolve({ candles: [] }),
        includeIntraday
          ? request(`/v3/historical-candle/intraday/${encodedKey}/${unit}/${interval}`)
          : Promise.resolve({ candles: [] })
      ]);
      const merged = new Map();
      for (const candle of [...(historical.candles || []), ...(intraday.candles || [])]) {
        if (Array.isArray(candle) && candle.length) merged.set(String(candle[0]), candle);
      }
      return { candles: [...merged.values()].sort((a, b) => Date.parse(a[0]) - Date.parse(b[0])) };
    },
    getLtp: ({ instrumentKeys } = {}) => {
      if (!Array.isArray(instrumentKeys) || instrumentKeys.length < 1 || instrumentKeys.length > 500 ||
          instrumentKeys.some(key => typeof key !== "string" || !key.trim())) {
        throw fail("UPSTOX_INSTRUMENT_KEYS_INVALID", 400);
      }
      return request("/v2/market-quote/ltp", { instrument_key: instrumentKeys.join(",") });
    }
  });
}
