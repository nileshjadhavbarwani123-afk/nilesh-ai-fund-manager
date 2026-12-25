const fail = reason => ({ accepted: false, reason, snapshot: null, strategyEligible: false, orderRouting: "DISABLED" });

/**
 * Combines independently verified underlying indicators and two-sided option
 * coverage into the browser paper engine's strict market_snapshot contract.
 * This is a data adapter only: it cannot authorize strategy or route orders.
 */
export function toNiftyPaperEngineSnapshot(underlyingAssembly, optionCoverage, { nowMs = Date.now(), maxAgeMs = 5000 } = {}) {
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0 || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1) {
    return fail("PAPER_SNAPSHOT_CLOCK_INVALID");
  }
  if (underlyingAssembly?.accepted !== true || !underlyingAssembly.snapshot) {
    return fail(underlyingAssembly?.reason || "UNDERLYING_SNAPSHOT_NOT_ACCEPTED");
  }
  const base = underlyingAssembly.snapshot;
  if (base.type !== "market_snapshot" || base.underlying !== "NIFTY" || base.sourceVerified !== true) {
    return fail("UNDERLYING_SNAPSHOT_NOT_VERIFIED");
  }
  const baseTs = Number(base.tsInMillis);
  if (!Number.isSafeInteger(baseTs) || baseTs <= 0 || baseTs > nowMs + 1000 || nowMs - baseTs > maxAgeMs) {
    return fail("UNDERLYING_SNAPSHOT_STALE");
  }
  const indicators = ["ltp", "ema9", "ema21", "vwap", "rsi", "momentum"];
  if (indicators.some(key => !Number.isFinite(Number(base[key]))) ||
      Number(base.ltp) <= 0 || Number(base.ema9) <= 0 || Number(base.ema21) <= 0 ||
      Number(base.vwap) <= 0 || Number(base.rsi) < 0 || Number(base.rsi) > 100) {
    return fail("UNDERLYING_INDICATORS_INVALID");
  }
  if (optionCoverage?.accepted !== true || optionCoverage?.sourceVerified !== true ||
      optionCoverage?.underlying !== "NIFTY" || !Array.isArray(optionCoverage.contracts)) {
    return fail(optionCoverage?.reason || "OPTION_COVERAGE_NOT_ACCEPTED");
  }
  const rows = optionCoverage.contracts;
  const ce = rows.filter(row => row?.side === "CE");
  const pe = rows.filter(row => row?.side === "PE");
  if (ce.length !== 3 || pe.length !== 3 || rows.length !== 6) return fail("OPTION_COVERAGE_MUST_BE_EXACTLY_3_CE_3_PE");
  const expiries = new Set(rows.map(row => row.expiry));
  const lotSizes = new Set(rows.map(row => Number(row.lotSize)));
  if (expiries.size !== 1 || lotSizes.size !== 1) return fail("OPTION_COVERAGE_MIXED_EXPIRY_OR_LOT_SIZE");
  const symbols = new Set();
  const normalized = [];
  const times = [baseTs];
  for (const row of rows) {
    const symbol = String(row?.symbol || "").trim().toUpperCase();
    const numeric = ["strike", "bid", "ask", "ltp", "volume", "oi", "oiChange", "iv", "delta", "thetaPerDay", "lotSize", "quoteTsMs"];
    if (!symbol || !/^NSE_NIFTY[A-Z0-9]{5,20}(CE|PE)$/.test(symbol) ||
        !symbol.endsWith(row.side) || numeric.some(key => row[key] === null || row[key] === undefined ||
          (typeof row[key] === "string" && row[key].trim() === "") || !Number.isFinite(Number(row[key]))) ||
        !/^\\d{4}-\\d{2}-\\d{2}$/.test(String(row.expiry || "")) ||
        Number(row.strike) <= 0 || Number(row.bid) <= 0 || Number(row.ask) < Number(row.bid) ||
        Number(row.ltp) <= 0 || Number(row.volume) < 0 || Number(row.oi) < 0 ||
        Number(row.iv) <= 0 || Math.abs(Number(row.delta)) > 1 || Number(row.thetaPerDay) < 0 ||
        !Number.isInteger(Number(row.lotSize)) || Number(row.lotSize) <= 0) {
      return fail("OPTION_CONTRACT_FIELDS_INVALID");
    }
    if (symbols.has(symbol)) return fail("OPTION_CONTRACT_DUPLICATE_SYMBOL");
    symbols.add(symbol);
    const quoteTs = Number(row.quoteTsMs);
    if (!Number.isSafeInteger(quoteTs) || quoteTs <= 0 || quoteTs > nowMs + 1000 || nowMs - quoteTs > maxAgeMs) {
      return fail("OPTION_CONTRACT_QUOTE_STALE");
    }
    const mid = (Number(row.bid) + Number(row.ask)) / 2;
    const spreadPct = mid > 0 ? (Number(row.ask) - Number(row.bid)) / mid * 100 : Infinity;
    if (!Number.isFinite(spreadPct) || spreadPct > 5) return fail("OPTION_CONTRACT_SPREAD_INVALID");
    times.push(quoteTs);
    normalized.push({
      symbol, type: row.side, strike: Number(row.strike), expiry: String(row.expiry),
      bid: Number(row.bid), ask: Number(row.ask), ltp: Number(row.ltp),
      volume: Number(row.volume), oi: Number(row.oi), oiChange: Number(row.oiChange),
      iv: Number(row.iv), delta: Number(row.delta), thetaPerDay: Number(row.thetaPerDay),
      lotSize: Number(row.lotSize)
    });
  }
  const snapshotTs = Math.min(...times);
  if (nowMs - snapshotTs > maxAgeMs) return fail("COMBINED_PAPER_SNAPSHOT_STALE");
  return {
    accepted: true,
    reason: null,
    sourceVerified: true,
    strategyEligible: false,
    orderRouting: "DISABLED",
    snapshot: {
      type: "market_snapshot",
      sourceVerified: true,
      underlying: "NIFTY",
      tsInMillis: snapshotTs,
      ltp: Number(base.ltp),
      ema9: Number(base.ema9),
      ema21: Number(base.ema21),
      vwap: Number(base.vwap),
      rsi: Number(base.rsi),
      momentum: Number(base.momentum),
      options: normalized
    }
  };
}
