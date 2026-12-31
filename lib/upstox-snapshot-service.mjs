import { analyzeMicroCandles, analyzeOrderBook, analyzeMarketRegime } from "./microstructure-intelligence.mjs";
import { assembleNiftySnapshot } from "./nifty-snapshot.mjs";
import { normalizeUpstoxTimestamp } from "./upstox-market-data.mjs";
import { validateNiftyOptionCoverage } from "./nifty-option-coverage.mjs";
import { toNiftyPaperEngineSnapshot } from "./nifty-paper-snapshot-adapter.mjs";

const fail = (reason, stage = null) => ({ accepted: false, reason, ...(stage ? { diagnostics: { stage } } : {}), strategyEligible: false, orderRouting: "DISABLED" });
const dateIST = ms => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
const quoteFor = (data, key) => {
  if (!data || typeof data !== "object") return null;
  return Object.values(data).find(row => row?.instrument_token === key || row?.instrument_key === key) ||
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
      (row?.underlying_symbol ?? row?.name) === "NIFTY" && ["CE","PE"].includes(row.instrument_type) &&
      typeof row.instrument_key === "string" && /^NSE_FO\|[0-9]+$/.test(row.instrument_key) &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.expiry || "") &&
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
      providerEventTime: normalizeUpstoxTimestamp(underlyingRaw?.exchange_timestamp ?? underlyingRaw?.timestamp ?? underlyingRaw?.last_trade_time)
    };
    const optionQuote = {
      bid: Number(optionRaw?.depth?.buy?.[0]?.price),
      ask: Number(optionRaw?.depth?.sell?.[0]?.price),
      lastPrice: Number(optionRaw?.last_price),
      providerEventTime: normalizeUpstoxTimestamp(optionRaw?.exchange_timestamp ?? optionRaw?.timestamp ?? optionRaw?.last_trade_time),
      volume: Number(optionRaw?.volume ?? 0),
      openInterest: Number(optionRaw?.oi ?? 0)
    };
    const toDate = dateIST(nowMs);
    const fromDate = dateIST(nowMs - 7 * 24 * 60 * 60_000);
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
        exchangeSymbol: `NSE_NIFTY${Number(optionContract.strike_price)}${selectedExpiry.replace(/-/g, "")}${side}`,
        side, strike: Number(optionContract.strike_price),
        lotSize: Number(optionContract.lot_size), tickSize: Number(optionContract.tick_size)
      },
      optionQuote,
      providerVerification: { provider: "upstox", authenticated: true, liveDataEntitled: true },
      now: nowMs
    });
    return { ...assembled, provider: "upstox", expiry: selectedExpiry, strategyEligible: false, orderRouting: "DISABLED" };
  } catch (error) {
    return fail(["UPSTOX_AUTH_OR_PERMISSION_FAILED","UPSTOX_TOKEN_NOT_CONFIGURED","UPSTOX_NETWORK_ERROR","UPSTOX_PROVIDER_ERROR","UPSTOX_INVALID_RESPONSE","UPSTOX_DATA_MISSING","UPSTOX_PROVIDER_REJECTED","UPSTOX_FETCH_UNAVAILABLE"].includes(error?.message)
      ? error.message : "UPSTOX_SNAPSHOT_PROVIDER_ERROR");
  }
}


/** Builds the dashboard paper-engine contract: one trusted NIFTY indicator set plus 3 CE and 3 PE quotes. */
export async function buildUpstoxNiftyPaperSnapshot({ client, expiry, nowMs = Date.now() } = {}) {
  if (!client || !Number.isSafeInteger(nowMs)) return fail("UPSTOX_PAPER_SNAPSHOT_REQUEST_INVALID", "request_validation");
  let stage = "option_contracts";
  try {
    const contractsRaw = await client.getOptionContracts();
    if (!Array.isArray(contractsRaw)) return fail("UPSTOX_CONTRACT_REFERENCE_INVALID");
    const contracts = contractsRaw.filter(row => row?.exchange === "NSE" && row?.segment === "NSE_FO" &&
      (row?.underlying_symbol ?? row?.name) === "NIFTY" && ["CE","PE"].includes(row.instrument_type) &&
      typeof row.instrument_key === "string" && /^NSE_FO\|[0-9]+$/.test(row.instrument_key) &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.expiry || "") &&
      Number.isFinite(Number(row.strike_price)) && Number(row.strike_price) > 0 &&
      Number.isInteger(Number(row.lot_size)) && Number(row.lot_size) > 0 &&
      Number.isFinite(Number(row.tick_size)) && Number(row.tick_size) > 0);
    const expiries = [...new Set(contracts.map(row => row.expiry))].filter(day => day >= dateIST(nowMs)).sort();
    const selectedExpiry = expiry || expiries[0];
    if (!selectedExpiry || !expiries.includes(selectedExpiry)) return fail("UPSTOX_NIFTY_EXPIRY_UNAVAILABLE");
    stage = "option_chain";
    const chain = await client.getOptionChain({ expiry: selectedExpiry });
    if (!Array.isArray(chain) || !chain.length) return fail("UPSTOX_OPTION_CHAIN_EMPTY");
    const spot = Number(chain[0]?.underlying_spot_price);
    if (!Number.isFinite(spot) || spot <= 0) return fail("UPSTOX_UNDERLYING_SPOT_INVALID");
    const rows = chain.filter(row => Number.isFinite(Number(row?.strike_price)) &&
      row?.call_options?.instrument_key && row?.put_options?.instrument_key)
      .sort((a,b) => Math.abs(Number(a.strike_price)-spot)-Math.abs(Number(b.strike_price)-spot))
      .slice(0,3);
    if (rows.length !== 3) return fail("UPSTOX_OPTION_CHAIN_COVERAGE_INSUFFICIENT");
    const selectedContracts = [];
    for (const row of rows) {
      for (const side of ["CE","PE"]) {
        const leg = side === "CE" ? row.call_options : row.put_options;
        const matches = contracts.filter(contract => contract.instrument_key === leg.instrument_key &&
          contract.expiry === selectedExpiry && contract.instrument_type === side &&
          Number(contract.strike_price) === Number(row.strike_price));
        if (matches.length !== 1) return fail("UPSTOX_CONTRACT_REFERENCE_MISMATCH");
        selectedContracts.push({ contract: matches[0], leg, side, strike: Number(row.strike_price) });
      }
    }
    const keys = ["NSE_INDEX|Nifty 50", ...selectedContracts.map(item => item.contract.instrument_key)];
    stage = "full_quotes";
    const quoteData = await client.getFullQuotes({ instrumentKeys: keys });
    const underlyingRaw = quoteFor(quoteData, "NSE_INDEX|Nifty 50");
    const underlyingQuote = {
      ltp: Number(underlyingRaw?.last_price),
      providerEventTime: normalizeUpstoxTimestamp(underlyingRaw?.exchange_timestamp ?? underlyingRaw?.timestamp ?? underlyingRaw?.last_trade_time)
    };
    const normalizedRows = selectedContracts.map(({ contract, leg, side, strike }) => {
      const quote = quoteFor(quoteData, contract.instrument_key);
      const bid = Number(quote?.depth?.buy?.[0]?.price);
      const ask = Number(quote?.depth?.sell?.[0]?.price);
      const ltp = Number(quote?.last_price);
      const quoteTsMs = normalizeUpstoxTimestamp(quote?.exchange_timestamp ?? quote?.timestamp ?? quote?.last_trade_time);
      const oi = Number(quote?.oi ?? leg.market_data?.oi);
      const prevOi = Number(leg.market_data?.prev_oi ?? oi);
      const greeks = leg.option_greeks || {};
      return {
        symbol: `NSE_NIFTY${strike}${selectedExpiry.replace(/-/g,"")}${side}`,
        side, strike, expiry: selectedExpiry, bid, ask, ltp,
        volume: Number(quote?.volume ?? leg.market_data?.volume),
        oi, oiChange: oi - prevOi,
        iv: Number(greeks.iv), delta: Number(greeks.delta),
        thetaPerDay: Math.abs(Number(greeks.theta)),
        lotSize: Number(contract.lot_size), quoteTsMs,
        depth: quote?.depth ?? null
      };
    });
    const first = normalizedRows[0];
    const firstContract = selectedContracts[0].contract;
    const firstQuote = quoteFor(quoteData, firstContract.instrument_key);
    stage = "historical_candles";
    const candlesData = await client.getIntradayCandles({
      instrumentKey: "NSE_INDEX|Nifty 50",
      toDate: dateIST(nowMs),
      fromDate: dateIST(nowMs - 7 * 24 * 60 * 60_000)
    });
    const candles = normalizeCandles(candlesData?.candles);
    if (!candles || candles.length < 22) return fail("UPSTOX_CANDLE_HISTORY_INSUFFICIENT_OR_INVALID");
    const latestCandle = candles.at(-1)?.timestamp;
    if (!latestCandle || latestCandle > nowMs + 1000 || nowMs - latestCandle > 10 * 60_000) return fail("UPSTOX_CANDLE_HISTORY_STALE");
    stage = "indicator_assembly";
    const underlyingAssembly = assembleNiftySnapshot({
      underlyingQuote, candles,
      optionContract: {
        exchangeSymbol: first.symbol, side: first.side, strike: first.strike,
        lotSize: Number(firstContract.lot_size), tickSize: Number(firstContract.tick_size)
      },
      optionQuote: {
        bid: Number(firstQuote?.depth?.buy?.[0]?.price),
        ask: Number(firstQuote?.depth?.sell?.[0]?.price),
        lastPrice: Number(firstQuote?.last_price),
        providerEventTime: normalizeUpstoxTimestamp(firstQuote?.exchange_timestamp ?? firstQuote?.timestamp ?? firstQuote?.last_trade_time),
        volume: Number(firstQuote?.volume ?? 0), openInterest: Number(firstQuote?.oi ?? 0)
      },
      providerVerification: { provider: "upstox", authenticated: true, liveDataEntitled: true },
      now: nowMs
    });
    if (underlyingAssembly.accepted !== true) return fail(underlyingAssembly.reason || "UPSTOX_UNDERLYING_ASSEMBLY_FAILED");
    stage = "option_coverage";
    const optionCoverage = validateNiftyOptionCoverage({
      accepted: true, sourceVerified: true, underlying: "NIFTY", contracts: normalizedRows
    }, { nowMs, maxAgeMs: 5000, minPerSide: 3 });
    if (optionCoverage.accepted !== true) return fail(optionCoverage.reason || "UPSTOX_OPTION_COVERAGE_REJECTED");
    stage = "paper_engine_adapter";
    const combined = toNiftyPaperEngineSnapshot(underlyingAssembly, optionCoverage, { nowMs, maxAgeMs: 5000 });
    return {
      ...combined, provider: "upstox", expiry: selectedExpiry,
      // Return the exact normalized exchange candles used for the indicators so
      // the dashboard can draw real OHLC bars instead of its synthetic demo chart.
      candles: candles.slice(-60),
      candleDiagnostics: {
        count: candles.length,
        latestTimestamp: latestCandle,
        ageMs: Math.max(0, nowMs - latestCandle)
      },
      microstructure: {
        underlyingCandles: analyzeMicroCandles(candles),\n        marketRegime: analyzeMarketRegime(candles),
        optionOrderBooks: normalizedRows.map(row => ({
          symbol: row.symbol,
          timestamp: row.quoteTsMs,
          side: row.side,
          strike: row.strike,
          ...analyzeOrderBook(row.depth)
        }))
      },
      status: combined.accepted ? "PAPER_SNAPSHOT_READY_REQUIRES_USER_REVIEW" : "WAIT",
      strategyEligible: false, orderRouting: "DISABLED"
    };
  } catch (error) {
    const reason = typeof error?.message === "string" && /^UPSTOX_[A-Z0-9_]+$/.test(error.message)
      ? error.message : "UPSTOX_PAPER_SNAPSHOT_PROVIDER_ERROR";
    return fail(reason, stage);
  }
}


/** Independent read-only NIFTY candle feed. Long ranges use native daily/weekly bars. */
export async function getUpstoxNiftyCandles({ client, nowMs = Date.now(), interval = 5, range = "1W" } = {}) {
  if (!client || !Number.isSafeInteger(nowMs)) return fail("UPSTOX_CANDLE_REQUEST_INVALID", "request_validation");
  const minuteIntervals = [1, 5, 10, 15, 30, 60];
  const ranges = { "1D": 1, "1W": 7, "1M": 30, "6M": 183, "1Y": 365, "5Y": 1826 };
  if (!minuteIntervals.includes(Number(interval)) || !Object.hasOwn(ranges, range)) {
    return fail("UPSTOX_CANDLE_REQUEST_INVALID", "request_validation");
  }
  try {
    const longRange = ["6M", "1Y", "5Y"].includes(range);
    const unit = range === "5Y" ? "weeks" : longRange ? "days" : Number(interval) === 60 ? "hours" : "minutes";
    const providerInterval = unit === "minutes" ? Number(interval) : unit === "hours" ? 1 : 1;
    const days = ranges[range];
    // On weekends and before the open, use the latest weekday so 1D history
    // can still show the previous session instead of an empty calendar day.
    let endMs = nowMs;
    const rangeIstNow = new Date(nowMs + 330 * 60_000);
    const rangeWeekday = rangeIstNow.getUTCDay();
    const rangeMinuteOfDay = rangeIstNow.getUTCHours() * 60 + rangeIstNow.getUTCMinutes();
    if (rangeWeekday === 0 || rangeWeekday === 6 || rangeMinuteOfDay < 555) {
      do { endMs -= 24 * 60 * 60_000; }
      while ([0, 6].includes(new Date(endMs + 330 * 60_000).getUTCDay()));
    }
    const toDate = dateIST(endMs);
    const fromDate = dateIST(endMs - Math.max(0, days - 1) * 24 * 60 * 60_000);
    const candlesData = await client.getIntradayCandles({
      instrumentKey: "NSE_INDEX|Nifty 50",
      toDate, fromDate, unit, interval: providerInterval,
      includeIntraday: !longRange
    });
    const candles = normalizeCandles(candlesData?.candles);
    if (!candles || candles.length < 2) return fail("UPSTOX_CANDLE_HISTORY_INSUFFICIENT_OR_INVALID", "candle_validation");
    const latestTimestamp = candles.at(-1)?.timestamp;
    const freshnessIstNow = new Date(nowMs + 330 * 60_000);
    const marketWeekday = freshnessIstNow.getUTCDay();
    const marketMinuteOfDay = freshnessIstNow.getUTCHours() * 60 + freshnessIstNow.getUTCMinutes();
    const marketSession = marketWeekday >= 1 && marketWeekday <= 5 && marketMinuteOfDay >= 555 && marketMinuteOfDay <= 930;
    const freshnessLimit = longRange ? 10 * 24 * 60 * 60_000 : marketSession ? 10 * 60_000 : 4 * 24 * 60 * 60_000;
    if (!latestTimestamp || latestTimestamp > nowMs + 1000 || nowMs - latestTimestamp > freshnessLimit) {
      return fail("UPSTOX_CANDLE_HISTORY_STALE", "candle_freshness");
    }
    const intervalLabel = unit === "minutes" ? `${providerInterval}m` : unit === "hours" ? "1h" : unit === "days" ? "1D" : "1W";
    return {
      accepted: true, sourceVerified: true, provider: "upstox", interval: intervalLabel, range,
      candles: candles.slice(-(longRange ? 260 : 500)),
      candleDiagnostics: {
        count: candles.length, latestTimestamp, interval: intervalLabel, range,
        ageMs: Math.max(0, nowMs - latestTimestamp),
        note: longRange ? "Long-range native daily/weekly OHLC; minute intervals apply to 1D/1W/1M." : undefined
      },
      strategyEligible: false, orderRouting: "DISABLED"
    };
  } catch (error) {
    const reason = typeof error?.message === "string" && /^UPSTOX_[A-Z0-9_]+$/.test(error.message)
      ? error.message : "UPSTOX_CANDLE_PROVIDER_ERROR";
    return fail(reason, "candle_provider");
  }
}
