import { assembleNiftySnapshot } from "./nifty-snapshot.mjs";
import { normalizeUpstoxTimestamp } from "./upstox-market-data.mjs";

const fail = reason => ({ accepted: false, reason, strategyEligible: false, orderRouting: "DISABLED" });
const dateIST = ms => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
const quoteFor = (data, key) => {
  if (!data || typeof data !== "object") return null;
  return Object.values(data).find(row => row?.instrument_token === key) ||
    data[key] || data[key.replace("|", ":")] || null;
};
const normalizeCandles = rows => {
  if (!Array.isArray(rows)) return null;
  const candles = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) return null;
    const timestamp = normalizeUpstoxTimestamp(row[0]);
    const [open, high, low, close, volume] = row.slice(1, 6).map(Number);
    if (!timestamp || ![open, high, low, close, volume].every(Number.isFinite) ||
        Math.min(open, high, low, close) <= 0 || high < low ||
        high < Math.max(open, close) || low > Math.min(open, close) || volume < 0) return null;
    candles.push({ timestamp, open, high, low, close, volume });
  }
  candles.sort((a,b) => a.timestamp-b.timestamp);
  if (candles.some((row,i) => i > 0 && row.timestamp <= candles[i-1].timestamp)) return null;
  return candles;
};

/** Builds a single-contract, exchange-timestamped NIFTY snapshot from Upstox read-only APIs. */
export async function buildUpstoxNiftySnapshot({ client, side = "CE", expiry, nowMs = Date.now() } = {}) {
  if (!client || !["CE","PE"].includes(side) || !Number.isSafeInteger(nowMs)) return fail("UPSTOX_SNAPSHOT_REQUEST_INVALID");
  try {
    const contractsRaw = await client.getOptionContracts();
    if (!Array.isArray(contractsRaw)) return fail("UPSTOX_CONTRACT_REFERENCE_INVALID");
    const contracts = contractsRaw.filter(row => row?.exchange === "NSE" && row?.segment === "NSE_FO" &&
      row?.underlying_symbol === "NIFTY" && ["CE","PE"].includes(row.instrument_type) &&
      typeof row.instrument_key === "string" && /^NSE_FO\\|[0-9]+$/.test(row.instrument_key) &&
      /^\\d{4}-\\d{2}-\\d{2}$/.test(row.expiry || "") &&
      Number.isFinite(Number(row.strike_price)) && Number(row.strike_price) > 0 &&
      Number.isInteger(Number(row.lot_size)) && Number(row.lot_size) > 0);
    const expiries = [...new Set(contracts.map(row => row.expiry))].filter(day => day >= dateIST(nowMs)).sort();
    const selectedExpiry = expiry || expiries[0];
    if (!selectedExpiry || !expiries.includes(selectedExpiry)) return fail("UPSTOX_NIFTY_EXPIRY_UNAVAILABLE");
    const [chainRaw] = await Promise.all([client.getOptionChain({ expiry: selectedExpiry })]);
    if (!Array.isArray(chainRaw) || !chainRaw.length) return fail("UPSTOX_OPTION_CHAIN_EMPTY");
    const spot = Number(chainRaw[0]?.underlying_spot_price);
    if (!Number.isFinite(spot) || spot <= 0) return fail("UPSTOX_UNDERLYING_SPOT_INVALID");
    const chainRows = chainRaw.filter(row => Number.isFinite(Number(row?.strike_price)) &&
      row?.call_options?.instrument_key && row?.put_options?.instrument_key)
      .sort((a,b) => Math.abs(Number(a.strike_price)-spot)-Math.abs(Number(b.strike_price)-spot));
    const chosen = chainRows.find(row => (side === "CE" ? row.call_options : row.put_options)?.instrument_key);
    if (!chosen) return fail("UPSTOX_ATM_CONTRACT_UNAVAILABLE");
    const leg = side === "CE" ? chosen.call_options : chosen.put_options;
    const contract = contracts.filter(row => row.instrument_key === leg.instrument_key &&
      row.expiry === selectedExpiry && row.instrument_type === side && Number(row.strike_price) === Number(chosen.strike_price));
    if (contract.length !== 1) return fail("UPSTOX_CONTRACT_REFERENCE_MISMATCH");
    const optionContract = contract[0];
    const quoteData = await client.getFullQuotes({ instrumentKeys: ["NSE_INDEX|Nifty 50", leg.instrument_key] });
    const underlyingRaw = quoteFor(quoteData, "NSE_INDEX|Nifty 50");
    const optionRaw = quoteFor(quoteData, leg.instrument_key);
    const underlyingQuote = {
      ltp: Number(underlyingRaw?.last_price),
      providerEventTime: normalizeUpstoxTimestamp(underlyingRaw?.timestamp)
    };
    const optionQuote = {
      bid: Number(optionRaw?.depth?.buy?.[0]?.price),
      ask: Number(optionRaw?.depth?.sell?.[0]?.price),
      lastPrice: Number(optionRaw?.last_price),
      providerEventTime: normalizeUpstoxTimestamp(optionRaw?.timestamp),
      volume: Number(optionRaw?.volume ?? 0),
      openInterest: Number(optionRaw?.oi ?? 0)
    };
    const toDate = dateIST(nowMs);
    const fromDate = dateIST(nowMs - 3 * 24 * 60 * 60_000);
    const candleData = await client.getIntradayCandles({
      instrumentKey: "NSE_INDEX|Nifty 50", toDate, fromDate
    });
    const candles = normalizeCandles(candleData?.candles);
    if (!candles || candles.length < 22) return fail("UPSTOX_CANDLE_HISTORY_INSUFFICIENT_OR_INVALID");
    const latestCandle = candles.at(-1)?.timestamp;
    if (!latestCandle || latestCandle > nowMs + 1000 || nowMs - latestCandle > 10 * 60_000) {
      return fail("UPSTOX_CANDLE_HISTORY_STALE");
    }
    const assembled = assembleNiftySnapshot({
      underlyingQuote, candles,
      optionContract: {
        exchangeSymbol: "NSE_NIFTY" + String(optionContract.trading_symbol || "").replace(/^NIFTY/i, "").replace(/\\s+/g, "").replace(/\\d{2}\\s+[A-Z]{3}\\s+\\d{2}/i, "") ,
        side, strike: Number(optionContract.strike_price),
        lotSize: Number(optionContract.lot_size), tickSize: Number(optionContract.tick_size)
      },
      optionQuote,
      providerVerification: { provider: "upstox", authenticated: true, liveDataEntitled: true },
      now: nowMs
    });
    return { ...assembled, provider: "upstox", expiry: selectedExpiry, strategyEligible: false, orderRouting: "DISABLED" };
  } catch (error) {
    return fail(["UPSTOX_AUTH_OR_PERMISSION_FAILED","UPSTOX_TOKEN_NOT_CONFIGURED","UPSTOX_NETWORK_ERROR","UPSTOX_PROVIDER_ERROR"].includes(error?.message)
      ? error.message : "UPSTOX_SNAPSHOT_PROVIDER_ERROR");
  }
}
