import { parseGrowwInstrumentCsv, parseGrowwExchangeTime } from "./groww-normalizers.mjs";
import { validateNiftyOptionCoverage } from "./nifty-option-coverage.mjs";

const fail = reason => ({
  accepted: false, reason, underlying: "NIFTY", counts: { CE: 0, PE: 0 },
  contracts: [], strategyEligible: false, orderRouting: "DISABLED"
});
const finite = value => (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) && Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) > 0;

/**
 * Builds a small, two-sided NIFTY option sample from Groww's documented
 * option-chain + quote payloads. Every selected contract gets its own
 * timestamped quote; no timestamp is fabricated from server receipt time.
 */
export async function buildGrowwNiftyOptionCoverage({
  getOptionChain, getOptionQuote, getInstrumentCsv, expiry,
  nowMs = Date.now(), providerVerification, contractsPerSide = 3
}) {
  if (![getOptionChain, getOptionQuote, getInstrumentCsv].every(fn => typeof fn === "function")) return fail("GROWW_OPTION_ADAPTERS_INCOMPLETE");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry || "") || !Number.isInteger(contractsPerSide) || contractsPerSide < 3) return fail("GROWW_OPTION_REQUEST_INVALID");
  if (providerVerification?.provider !== "groww" || providerVerification?.authenticated !== true ||
      providerVerification?.liveDataEntitled !== true) return fail("GROWW_PROVIDER_NOT_VERIFIED");

  try {
    const [chain, csv] = await Promise.all([getOptionChain({ expiry }), getInstrumentCsv()]);
    if (!chain || !positive(chain.underlying_ltp) || !chain.strikes || typeof chain.strikes !== "object") return fail("GROWW_OPTION_CHAIN_PAYLOAD_INVALID");
    const index = parseGrowwInstrumentCsv(csv);
    if (!index.accepted) return fail(index.reason);
    const reference = new Map(index.contracts.filter(row => row.expiry === expiry).map(row => [row.tradingSymbol, row]));
    const candidates = { CE: [], PE: [] };
    for (const [strikeText, strikeRow] of Object.entries(chain.strikes)) {
      const strike = Number(strikeText);
      if (!positive(strike) || !strikeRow || typeof strikeRow !== "object") continue;
      for (const side of ["CE", "PE"]) {
        const leg = strikeRow[side];
        if (!leg || typeof leg.trading_symbol !== "string") continue;
        const instrument = reference.get(leg.trading_symbol);
        const greeks = leg.greeks;
        if (!instrument || instrument.side !== side || instrument.strike !== strike ||
            !greeks || !positive(leg.ltp) || !finite(leg.open_interest) || !finite(leg.volume) ||
            !finite(greeks.iv) || !finite(greeks.delta) || !finite(greeks.theta)) continue;
        candidates[side].push({ side, strike, leg, instrument });
      }
    }
    for (const side of ["CE", "PE"]) {
      candidates[side].sort((a, b) => Math.abs(a.strike - Number(chain.underlying_ltp)) - Math.abs(b.strike - Number(chain.underlying_ltp)));
      candidates[side] = candidates[side].slice(0, contractsPerSide);
      if (candidates[side].length < contractsPerSide) return fail("GROWW_OPTION_CHAIN_COVERAGE_INSUFFICIENT");
    }

    const selected = [...candidates.CE, ...candidates.PE];
    const rows = await Promise.all(selected.map(async ({ side, strike, leg, instrument }) => {
      const quote = await getOptionQuote({ tradingSymbol: instrument.tradingSymbol });
      return {
        symbol: `NSE_${instrument.tradingSymbol}`,
        side, strike, expiry,
        bid: Number(quote?.bid_price),
        ask: Number(quote?.offer_price),
        ltp: Number(quote?.last_price),
        volume: Number(quote?.volume ?? leg.volume),
        oi: Number(quote?.open_interest ?? leg.open_interest),
        oiChange: Number(quote?.oi_day_change),
        iv: Number(leg.greeks.iv),
        delta: Number(leg.greeks.delta),
        // Browser paper engine stores theta decay as a non-negative magnitude.
        thetaPerDay: Math.abs(Number(leg.greeks.theta)),
        lotSize: instrument.lotSize,
        quoteTsMs: parseGrowwExchangeTime(quote?.last_trade_time)
      };
    }));
    const validated = validateNiftyOptionCoverage({
      accepted: true, sourceVerified: true, underlying: "NIFTY", contracts: rows
    }, { nowMs });
    return {
      ...validated,
      underlyingLtp: Number(chain.underlying_ltp),
      expiry,
      source: "GROWW_OPTION_CHAIN_AND_PER_CONTRACT_QUOTES",
      strategyEligible: false,
      orderRouting: "DISABLED"
    };
  } catch (error) {
    return fail(error?.message === "GROWW_SUBSCRIPTION_OR_PERMISSION_REQUIRED"
      ? error.message : error?.message === "GROWW_AUTHENTICATION_FAILED"
        ? error.message : "GROWW_OPTION_COVERAGE_PROVIDER_ERROR");
  }
}
