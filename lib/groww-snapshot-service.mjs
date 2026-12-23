import { parseGrowwInstrumentCsv, normalizeGrowwCandles, parseGrowwExchangeTime } from "./groww-normalizers.mjs";
import { assembleNiftySnapshot } from "./nifty-snapshot.mjs";

const fail = reason => ({ accepted: false, reason, strategyEligible: false, orderRouting: "DISABLED" });
const positive = value => Number.isFinite(Number(value)) && Number(value) > 0;

/**
 * Provider-neutral orchestration boundary for a Groww NIFTY snapshot.
 * Adapters must return normalized objects; raw provider payloads are never
 * trusted as strategy inputs. No order-placement capability exists here.
 */
export async function buildGrowwNiftySnapshot({
  getUnderlyingQuote, getOptionChain, getHistoricalCandles, getOptionQuote,
  getInstrumentCsv, side, expiry, now = Date.now(), providerVerification
}) {
  if (!["CE", "PE"].includes(side)) return fail("INVALID_OPTION_SIDE");
  if (![getUnderlyingQuote, getOptionChain, getHistoricalCandles, getOptionQuote, getInstrumentCsv].every(fn => typeof fn === "function")) {
    return fail("GROWW_ADAPTERS_INCOMPLETE");
  }
  if (providerVerification?.provider !== "groww" ||
      providerVerification?.authenticated !== true ||
      providerVerification?.liveDataEntitled !== true) return fail("GROWW_PROVIDER_NOT_VERIFIED");
  try {
    const [underlyingRaw, chainRaw, candlesRaw, csvRaw] = await Promise.all([
      getUnderlyingQuote(), getOptionChain({ expiry }), getHistoricalCandles({ underlying: "NIFTY", interval: "5minute" }), getInstrumentCsv()
    ]);
    const underlyingQuote = {
      ltp: Number(underlyingRaw?.last_price),
      providerEventTime: parseGrowwExchangeTime(underlyingRaw?.last_trade_time)
    };
    const normalizedCandles = normalizeGrowwCandles(candlesRaw);
    if (!normalizedCandles.accepted) return fail(normalizedCandles.reason);
    const instrumentIndex = parseGrowwInstrumentCsv(csvRaw);
    if (!instrumentIndex.accepted) return fail(instrumentIndex.reason);
    const contracts = instrumentIndex.contracts.filter(c => c.side === side && (!expiry || c.expiry === expiry));
    if (!contracts.length) return fail("NIFTY_OPTION_CONTRACT_NOT_FOUND");
    const chain = Array.isArray(chainRaw?.options) ? chainRaw.options : [];
    const spot = underlyingQuote.ltp;
    if (!positive(spot)) return fail("INVALID_UNDERLYING_QUOTE");
    const chainRows = chain.filter(row => positive(row?.strike_price ?? row?.strike));
    if (!chainRows.length) return fail("NIFTY_OPTION_CHAIN_EMPTY");
    const nearestStrike = chainRows.reduce((best, row) =>
      Math.abs(Number(row.strike_price ?? row.strike) - spot) < Math.abs(best - spot)
        ? Number(row.strike_price ?? row.strike) : best,
    Number(chainRows[0].strike_price ?? chainRows[0].strike));
    const contract = contracts.find(c => c.strike === nearestStrike);
    if (!contract) return fail("ATM_CONTRACT_NOT_IN_INSTRUMENT_REFERENCE");
    const chainRow = chainRows.find(row => Number(row.strike_price ?? row.strike) === nearestStrike);
    const chainLeg = chainRow?.[side.toLowerCase()] ?? chainRow?.[side] ?? {};
    const optionRaw = await getOptionQuote({ tradingSymbol: contract.tradingSymbol, growwSymbol: contract.growwSymbol });
    const optionQuote = {
      bid: Number(optionRaw?.bid_price ?? optionRaw?.bid),
      ask: Number(optionRaw?.offer_price ?? optionRaw?.ask_price ?? optionRaw?.ask),
      lastPrice: Number(optionRaw?.last_price),
      providerEventTime: parseGrowwExchangeTime(optionRaw?.last_trade_time),
      volume: Number(optionRaw?.volume ?? chainLeg?.volume ?? 0),
      openInterest: Number(optionRaw?.open_interest ?? chainLeg?.open_interest ?? 0)
    };
    const result = assembleNiftySnapshot({
      underlyingQuote, candles: normalizedCandles.candles,
      optionContract: {
        exchangeSymbol: contract.tradingSymbol.startsWith("NSE_") ? contract.tradingSymbol : `NSE_${contract.tradingSymbol}`,
        side, strike: contract.strike, lotSize: contract.lotSize, tickSize: contract.tickSize
      },
      optionQuote, providerVerification, now
    });
    return { ...result, orderRouting: "DISABLED" };
  } catch (error) {
    return fail(error?.message === "GROWW_SUBSCRIPTION_OR_PERMISSION_REQUIRED"
      ? "GROWW_SUBSCRIPTION_OR_PERMISSION_REQUIRED"
      : error?.message === "GROWW_AUTHENTICATION_FAILED"
        ? "GROWW_AUTHENTICATION_FAILED" : "GROWW_SNAPSHOT_PROVIDER_ERROR");
  }
}
