/**
 * Conservative, deterministic NIFTY options decision engine.
 * Produces suggestions only; it never places, modifies, or cancels orders.
 */
const finite = value =>
  (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
  Number.isFinite(Number(value));

const positive = value => finite(value) && Number(value) > 0;

const wait = reason => ({
  decision: "WAIT",
  reason,
  orderRouting: "DISABLED",
  strategyEligible: false
});

export function evaluateNiftyDecision(snapshot, {
  nowMs = Date.now(),
  maxSnapshotAgeMs = 5000,
  maxSpreadPct = 2,
  dailyPnl = 0,
  dailyLossLimit = 500,
  position = null
} = {}) {
  if (!finite(nowMs) || !positive(maxSnapshotAgeMs) ||
      !positive(maxSpreadPct) || !finite(dailyPnl) ||
      !positive(dailyLossLimit)) return wait("RISK_CONFIG_INVALID");

  // Existing long-option positions are managed before considering new entries.
  if (position !== null) {
    if (!position || typeof position !== "object" || Array.isArray(position) ||
        typeof position.symbol !== "string" ||
        !positive(position.entryPremium) ||
        !positive(position.targetPremium) ||
        !positive(position.stopLossPremium) ||
        !positive(position.lastPrice) ||
        !(Number(position.stopLossPremium) < Number(position.entryPremium)) ||
        !(Number(position.entryPremium) < Number(position.targetPremium)) ||
        (position.targetPremium <= position.stopLossPremium)) {
      return wait("POSITION_RISK_FIELDS_INVALID");
    }
    if (snapshot?.option?.symbol !== position.symbol) return wait("POSITION_CONTRACT_MISMATCH");
    if (Number(position.lastPrice) >= Number(position.targetPremium)) {
      return { decision: "EXIT", reason: "TARGET_REACHED", orderRouting: "DISABLED", strategyEligible: false };
    }
    if (Number(position.lastPrice) <= Number(position.stopLossPremium)) {
      return { decision: "EXIT", reason: "STOP_LOSS_REACHED", orderRouting: "DISABLED", strategyEligible: false };
    }
    if (Number(dailyPnl) <= -Number(dailyLossLimit)) {
      return { decision: "EXIT", reason: "DAILY_LOSS_LIMIT_REACHED", orderRouting: "DISABLED", strategyEligible: false };
    }
    return wait("POSITION_OPEN_NO_EXIT_TRIGGER");
  }

  if (Number(dailyPnl) <= -Number(dailyLossLimit)) return wait("DAILY_LOSS_LIMIT_REACHED");
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) ||
      snapshot.accepted !== true) return wait("SNAPSHOT_NOT_ACCEPTED");
  if (snapshot.sourceVerified !== true) return wait("MARKET_SOURCE_NOT_VERIFIED");
  if (snapshot.strategyEligible !== true) return wait("STRATEGY_NOT_AUTHORIZED");

  const age = Number(nowMs) - Number(snapshot.tsInMillis);
  if (!positive(snapshot.tsInMillis) || !Number.isFinite(age) ||
      age < -1000 || age > Number(maxSnapshotAgeMs)) return wait("SNAPSHOT_STALE_OR_FUTURE");

  const indicators = snapshot.indicators;
  const option = snapshot.option;
  if (!positive(snapshot.underlyingLtp) || !indicators || !option ||
      !["CE", "PE"].includes(option.type) ||
      typeof option.symbol !== "string" ||
      !positive(option.bid) || !positive(option.ask) ||
      !positive(option.lastPrice) ||
      !finite(indicators.ema9) || !finite(indicators.ema21) ||
      !finite(indicators.vwap) || !finite(indicators.rsi) ||
      !finite(indicators.momentum)) return wait("SNAPSHOT_FIELDS_INVALID");

  const spread = (Number(option.ask) - Number(option.bid)) /
    ((Number(option.ask) + Number(option.bid)) / 2) * 100;
  if (Number(option.bid) > Number(option.ask) || !Number.isFinite(spread) ||
      spread < 0 || spread > Number(maxSpreadPct)) return wait("OPTION_SPREAD_TOO_WIDE");

  const bullish = Number(indicators.ema9) > Number(indicators.ema21) &&
    Number(snapshot.underlyingLtp) > Number(indicators.vwap) &&
    Number(indicators.rsi) >= 55 && Number(indicators.rsi) <= 70 &&
    Number(indicators.momentum) > 0;
  const bearish = Number(indicators.ema9) < Number(indicators.ema21) &&
    Number(snapshot.underlyingLtp) < Number(indicators.vwap) &&
    Number(indicators.rsi) >= 30 && Number(indicators.rsi) <= 45 &&
    Number(indicators.momentum) < 0;

  if (bullish && option.type === "CE") {
    return { decision: "BUY CE", reason: "BULLISH_TREND_CONFIRMED", optionSymbol: option.symbol, referencePremium: Number(option.ask), orderRouting: "DISABLED", strategyEligible: true };
  }
  if (bearish && option.type === "PE") {
    return { decision: "BUY PE", reason: "BEARISH_TREND_CONFIRMED", optionSymbol: option.symbol, referencePremium: Number(option.ask), orderRouting: "DISABLED", strategyEligible: true };
  }
  return wait("NO_COMPLETE_DIRECTIONAL_SETUP");
}
