import { parseGrowwInstrumentCsv, normalizeGrowwCandles, parseGrowwExchangeTime } from "./groww-normalizers.mjs";
import { assembleNiftySnapshot } from "./nifty-snapshot.mjs";

const fail = reason => ({ accepted: false, reason, strategyEligible: false, orderRouting: "DISABLED" });
const positive = value => Number.isFinite(Number(value)) && Number(value) > 0;

/**
 * Provider-neutral orchestration boundary for a verified Groww NIFTY snapshot.
 * All provider access is injected; this module cannot place broker orders.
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
    const [underlyingRaw, chainRaw, csvRaw] = await Promise.all([
      getUnderlyingQuote(), getOptionChain({ expiry, side }), getInstrumentCsv()
    ]);
    const underlyingQuote = {
      ltp: Number(underlyingRaw?.last_price ?? underlyingRaw?.ltp),
      providerEventTime: parseGrowwExchangeTime(underlyingRaw?.last_trade_time ?? underlyingRaw?.providerEventTime)
    };
    const instrumentIndex = parseGrowwInstrumentCsv(csvRaw);
    if (!instrumentIndex.accepted) return fail(instrumentIndex.reason);
    const normalizedCandles = normalizeGrowwCandles(
      await getHistoricalCandles({
        growwSymbol: instrumentIndex.underlying.growwSymbol,
        exchange: "NSE", segment: "CASH", interval: "5minute"
      })
    );
    if (!normalizedCandles.accepted) return fail(normalizedCandles.reason);
    const latestCandleTime = normalizedCandles.candles.at(-1).timestamp;
    if (latestCandleTime > now + 1000 || now - latestCandleTime > 10 * 60_000) return fail("STALE_OR_INVALID_HISTORICAL_CANDLES");

    const selected = chainRaw?.selectedOption;
    const chainStrike = Number(selected?.strike);
    const chainSymbol = typeof selected?.exchangeSymbol === "string"
      ? selected.exchangeSymbol.replace(/^NSE_/, "") : "";
    if (chainRaw?.accepted !== true || selected?.side !== side || !positive(chainStrike) || !chainSymbol) {
      return fail("NIFTY_OPTION_CHAIN_SELECTION_INVALID");
    }
    const contracts = instrumentIndex.contracts.filter(c =>
      c.side === side && c.strike === chainStrike && (!expiry || c.expiry === expiry) &&
      c.tradingSymbol === chainSymbol
    );
    if (contracts.length !== 1) return fail("ATM_CONTRACT_NOT_IN_INSTRUMENT_REFERENCE");
    const contract = contracts[0];
    const optionRaw = await getOptionQuote({
      tradingSymbol: contract.tradingSymbol, growwSymbol: contract.growwSymbol,
      exchangeSymbol: selected.exchangeSymbol
    });
    const optionQuote = {
      bid: Number(optionRaw?.bid_price ?? optionRaw?.bid ?? optionRaw?.quote?.bid),
      ask: Number(optionRaw?.offer_price ?? optionRaw?.ask_price ?? optionRaw?.ask ?? optionRaw?.quote?.ask),
      lastPrice: Number(optionRaw?.last_price ?? optionRaw?.lastPrice ?? optionRaw?.quote?.lastPrice),
      providerEventTime: parseGrowwExchangeTime(optionRaw?.last_trade_time ?? optionRaw?.providerEventTime),
      volume: Number(optionRaw?.volume ?? 0),
      openInterest: Number(optionRaw?.open_interest ?? optionRaw?.openInterest ?? 0)
    };
    const result = assembleNiftySnapshot({
      underlyingQuote, candles: normalizedCandles.candles,
      optionContract: {
        exchangeSymbol: selected.exchangeSymbol.startsWith("NSE_") ? selected.exchangeSymbol : `NSE_${contract.tradingSymbol}`,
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
