/**
 * Conservative, deterministic NIFTY options decision engine.
 * Produces suggestions only; it never places, modifies, or cancels orders.
 */
const finite = value =>
  (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
  Number.isFinite(Number(value));

const positive = value => finite(value) && Number(value) > 0;
const validNiftyOptionSymbol = value =>
  typeof value === "string" && /^NSE_NIFTY[A-Z0-9]{5,20}(CE|PE)$/.test(value);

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

  // No entry or price-triggered exit is allowed without a fresh, trusted snapshot.
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) ||
      snapshot.accepted !== true) return wait("SNAPSHOT_NOT_ACCEPTED");
  if (snapshot.sourceVerified !== true) return wait("MARKET_SOURCE_NOT_VERIFIED");
  if (snapshot.strategyEligible !== true) return wait("STRATEGY_NOT_AUTHORIZED");

  const age = Number(nowMs) - Number(snapshot.tsInMillis);
  if (!positive(snapshot.tsInMillis) || !Number.isFinite(age) ||
      age < -1000 || age > Number(maxSnapshotAgeMs)) return wait("SNAPSHOT_STALE_OR_FUTURE");

  const option = snapshot.option;
  if (!option || !["CE", "PE"].includes(option.type) ||
      !validNiftyOptionSymbol(option.symbol) ||
      !positive(option.bid) || !positive(option.ask) ||
      !positive(option.lastPrice)) return wait("SNAPSHOT_FIELDS_INVALID");

  const spread = (Number(option.ask) - Number(option.bid)) /
    ((Number(option.ask) + Number(option.bid)) / 2) * 100;
  if (Number(option.bid) > Number(option.ask) || !Number.isFinite(spread) ||
      spread < 0 || spread > Number(maxSpreadPct)) return wait("OPTION_SPREAD_TOO_WIDE");

  // A daily loss lock blocks new entries. An open position is only marked
  // EXIT after the fresh, verified quote above has passed all contract checks.
  if (Number(dailyPnl) <= -Number(dailyLossLimit)) {
    return position === null
      ? wait("DAILY_LOSS_LIMIT_REACHED")
      : { decision: "EXIT", reason: "DAILY_LOSS_LIMIT_REACHED", orderRouting: "DISABLED", strategyEligible: false };
  }

  // Existing positions are managed using the current verified option quote,
  // never a cached lastPrice supplied by the position record.
  if (position !== null) {
    if (!position || typeof position !== "object" || Array.isArray(position) ||
        typeof position.symbol !== "string" ||
        !positive(position.entryPremium) ||
        !positive(position.targetPremium) ||
        !positive(position.stopLossPremium) ||
        !(Number(position.stopLossPremium) < Number(position.entryPremium)) ||
        !(Number(position.entryPremium) < Number(position.targetPremium))) {
      return wait("POSITION_RISK_FIELDS_INVALID");
    }
    if (option.symbol !== position.symbol) return wait("POSITION_CONTRACT_MISMATCH");
    if (Number(option.lastPrice) >= Number(position.targetPremium)) {
      return { decision: "EXIT", reason: "TARGET_REACHED", orderRouting: "DISABLED", strategyEligible: false };
    }
    if (Number(option.lastPrice) <= Number(position.stopLossPremium)) {
      return { decision: "EXIT", reason: "STOP_LOSS_REACHED", orderRouting: "DISABLED", strategyEligible: false };
    }
    return wait("POSITION_OPEN_NO_EXIT_TRIGGER");
  }

  const indicators = snapshot.indicators;
  if (!positive(snapshot.underlyingLtp) || !indicators ||
      !finite(indicators.ema9) || !finite(indicators.ema21) ||
      !finite(indicators.vwap) || !finite(indicators.rsi) ||
      !finite(indicators.momentum)) return wait("SNAPSHOT_FIELDS_INVALID");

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
