/**
 * Maps the read-only market assembler contract to the decision-engine contract.
 * This adapter never grants strategy authorization or enables broker routing.
 */
export function toNiftyDecisionSnapshot(assemblyResult, optionIndex = 0) {
  const reject = reason => ({
    accepted: false,
    reason,
    sourceVerified: false,
    strategyEligible: false,
    orderRouting: "DISABLED"
  });

  if (!assemblyResult || assemblyResult.accepted !== true ||
      !assemblyResult.snapshot || typeof assemblyResult.snapshot !== "object") {
    return reject(assemblyResult?.reason || "ASSEMBLED_SNAPSHOT_NOT_ACCEPTED");
  }
  const source = assemblyResult.snapshot;
  if (!Number.isInteger(optionIndex) || optionIndex < 0 ||
      !Array.isArray(source.options) || !source.options[optionIndex]) {
    return reject("DECISION_OPTION_NOT_AVAILABLE");
  }
  const selected = source.options[optionIndex];
  if (source.underlying !== "NIFTY" ||
      !Number.isFinite(Number(source.tsInMillis)) ||
      !Number.isFinite(Number(source.ltp)) ||
      ![source.ema9, source.ema21, source.vwap, source.rsi, source.momentum].every(
        value => Number.isFinite(Number(value))
      ) ||
      !["CE", "PE"].includes(selected.side) ||
      typeof selected.symbol !== "string") {
    return reject("ASSEMBLED_SNAPSHOT_FIELDS_INVALID");
  }

  return {
    accepted: true,
    sourceVerified: source.sourceVerified === true,
    // Deliberately false until a separate, reviewed authorization step exists.
    strategyEligible: false,
    tsInMillis: Number(source.tsInMillis),
    underlyingLtp: Number(source.ltp),
    indicators: {
      ema9: Number(source.ema9),
      ema21: Number(source.ema21),
      vwap: Number(source.vwap),
      rsi: Number(source.rsi),
      momentum: Number(source.momentum)
    },
    option: {
      type: selected.side,
      symbol: selected.symbol,
      bid: Number(selected.bid),
      ask: Number(selected.ask),
      lastPrice: Number(selected.ltp),
      lotSize: Number(selected.lotSize)
    },
    orderRouting: "DISABLED"
  };
}
