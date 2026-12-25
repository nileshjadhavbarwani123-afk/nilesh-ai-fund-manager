const fail = reason => ({ accepted: false, reason, contracts: [], strategyEligible: false, orderRouting: "DISABLED" });
const finite = value => (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) && Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;

/**
 * Validates an already provider-normalized NIFTY option-chain snapshot.
 * This intentionally does not guess Groww's raw chain schema or fetch data.
 * Every quote must carry its own provider event timestamp.
 */
export function validateNiftyOptionCoverage(input, { nowMs = Date.now(), maxAgeMs = 5000, minPerSide = 3 } = {}) {
  if (!input || input.underlying !== "NIFTY" || !Array.isArray(input.contracts)) return fail("OPTION_CHAIN_INPUT_INVALID");
  if (!finite(nowMs) || Number(nowMs) <= 0 || !positive(maxAgeMs) ||
      !Number.isInteger(minPerSide) || minPerSide < 1) return fail("OPTION_CHAIN_VALIDATION_CONFIG_INVALID");
  if (input.sourceVerified !== true) return fail("OPTION_CHAIN_SOURCE_UNVERIFIED");
  if (input.accepted !== true) return fail("OPTION_CHAIN_SOURCE_NOT_ACCEPTED");
  if (input.contracts.length < minPerSide * 2) return fail("OPTION_CHAIN_COVERAGE_INSUFFICIENT");

  const symbols = new Set();
  const counts = { CE: 0, PE: 0 };
  const normalized = [];
  for (const row of input.contracts) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return fail("OPTION_CONTRACT_INVALID");
    const { symbol, side, strike, expiry, bid, ask, ltp, volume, oi, oiChange, iv, delta, thetaPerDay, lotSize, quoteTsMs } = row;
    if (typeof symbol !== "string" || !/^NSE_NIFTY[A-Z0-9]{5,20}(CE|PE)$/.test(symbol) ||
        !["CE", "PE"].includes(side) || !symbol.endsWith(side) ||
        !/^\\d{4}-\\d{2}-\\d{2}$/.test(expiry || "") ||
        !positive(strike) || !positive(bid) || !positive(ask) || !positive(ltp) ||
        !finite(volume) || Number(volume) < 0 || !finite(oi) || Number(oi) < 0 ||
        !finite(oiChange) || !positive(iv) || !finite(delta) || Math.abs(Number(delta)) > 1 ||
        !finite(thetaPerDay) || !Number.isInteger(Number(lotSize)) || Number(lotSize) <= 0 ||
        !positive(quoteTsMs)) return fail("OPTION_CONTRACT_FIELDS_INVALID");
    if (symbols.has(symbol)) return fail("OPTION_CHAIN_DUPLICATE_SYMBOL");
    symbols.add(symbol);
    const age = Number(nowMs) - Number(quoteTsMs);
    if (age < -1000 || age > Number(maxAgeMs)) return fail("OPTION_CHAIN_QUOTE_STALE_OR_FUTURE");
    if (Number(bid) > Number(ask)) return fail("OPTION_CHAIN_BID_ASK_CROSSED");
    const mid = (Number(bid) + Number(ask)) / 2;
    const spreadPct = (Number(ask) - Number(bid)) / mid * 100;
    if (!Number.isFinite(spreadPct) || spreadPct > 5) return fail("OPTION_CHAIN_SPREAD_TOO_WIDE");
    counts[side]++;
    normalized.push({
      symbol, side, strike: Number(strike), expiry, bid: Number(bid), ask: Number(ask), ltp: Number(ltp),
      volume: Number(volume), oi: Number(oi), oiChange: Number(oiChange), iv: Number(iv),
      delta: Number(delta), thetaPerDay: Number(thetaPerDay), lotSize: Number(lotSize),
      quoteTsMs: Number(quoteTsMs), spreadPct
    });
  }
  if (counts.CE < minPerSide || counts.PE < minPerSide) return fail("OPTION_CHAIN_CE_PE_COVERAGE_INSUFFICIENT");
  const expiries = new Set(normalized.map(row => row.expiry));
  if (expiries.size !== 1) return fail("OPTION_CHAIN_MIXED_EXPIRIES");
  const lotSizes = new Set(normalized.map(row => row.lotSize));
  if (lotSizes.size !== 1) return fail("OPTION_CHAIN_MIXED_LOT_SIZES");
  return {
    accepted: true, reason: null, underlying: "NIFTY", sourceVerified: true,
    counts, contracts: normalized, strategyEligible: false, orderRouting: "DISABLED"
  };
}
