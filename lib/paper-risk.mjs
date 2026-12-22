/**
 * Deterministic paper-only risk gate. This module never places broker orders.
 * Monetary limits are defaults for simulation and must not be interpreted as
 * a recommendation to trade or as evidence of a profitable strategy.
 */
export const DEFAULT_PAPER_LIMITS = Object.freeze({
  maxRiskPerTrade: 50,
  maxDailyLoss: 100,
  maxConsecutiveLosses: 2,
  maxTradesPerDay: 2,
  maxQuoteAgeMs: 5000,
  stopLossPct: 0.15,
  estimatedCharges: 4,
  adverseSlippagePct: 0.01
});

const finitePositive = value => Number.isFinite(Number(value)) && Number(value) > 0;
const roundMoney = value => Math.round((value + Number.EPSILON) * 100) / 100;

export function calculatePaperNetPnl({ entryPremium, exitPremium, quantity, charges = 0, slippage = 0 }) {
  if (![entryPremium, exitPremium, quantity, charges, slippage].every(v => Number.isFinite(Number(v)))) {
    throw new TypeError("PAPER_PNL_INPUT_INVALID");
  }
  if (Number(entryPremium) <= 0 || Number(exitPremium) < 0 || Number(quantity) <= 0 ||
      Number(charges) < 0 || Number(slippage) < 0) {
    throw new RangeError("PAPER_PNL_INPUT_OUT_OF_RANGE");
  }
  return roundMoney((Number(exitPremium) - Number(entryPremium)) * Number(quantity) -
    Number(charges) - Number(slippage));
}

export function assessPaperEntry(snapshot, limits = {}) {
  const cfg = { ...DEFAULT_PAPER_LIMITS, ...limits };
  const wait = reason => ({ allowed: false, signal: "WAIT", reason, orderRouting: "DISABLED" });

  if (!snapshot || typeof snapshot !== "object") return wait("SNAPSHOT_MISSING");

  // Invalid or non-finite risk configuration must never silently disable a lock.
  const numericLimits = [
    cfg.maxRiskPerTrade, cfg.maxDailyLoss, cfg.maxConsecutiveLosses,
    cfg.maxTradesPerDay, cfg.maxQuoteAgeMs, cfg.stopLossPct,
    cfg.estimatedCharges, cfg.adverseSlippagePct
  ].map(Number);
  if (!numericLimits.every(Number.isFinite) ||
      numericLimits[0] <= 0 || numericLimits[1] <= 0 ||
      !Number.isInteger(numericLimits[2]) || numericLimits[2] < 1 ||
      !Number.isInteger(numericLimits[3]) || numericLimits[3] < 1 ||
      numericLimits[4] <= 0 || numericLimits[5] <= 0 || numericLimits[5] >= 1 ||
      numericLimits[6] < 0 || numericLimits[7] < 0) {
    return wait("RISK_CONFIGURATION_INVALID");
  }

  if (snapshot.sourceVerified !== true) return wait("FEED_NOT_VERIFIED");
  if (!Number.isFinite(snapshot.tsInMillis) || snapshot.tsInMillis <= 0) return wait("EXCHANGE_TIMESTAMP_INVALID");
  const age = Date.now() - snapshot.tsInMillis;
  if (age < -1000 || age > cfg.maxQuoteAgeMs) return wait("QUOTE_STALE_OR_FUTURE");
  if (snapshot.underlying !== "NIFTY") return wait("UNDERLYING_NOT_ALLOWED");
  if (snapshot.positionOpen === true) return wait("POSITION_ALREADY_OPEN");
  const dailyNetPnl = Number(snapshot.dailyNetPnl ?? 0);
  const consecutiveLosses = Number(snapshot.consecutiveLosses ?? 0);
  const tradesToday = Number(snapshot.tradesToday ?? 0);
  if (![dailyNetPnl, consecutiveLosses, tradesToday].every(Number.isFinite) ||
      consecutiveLosses < 0 || tradesToday < 0 ||
      !Number.isInteger(consecutiveLosses) || !Number.isInteger(tradesToday)) {
    return wait("DAILY_RISK_STATE_INVALID");
  }
  if (dailyNetPnl <= -cfg.maxDailyLoss) return wait("DAILY_LOSS_LOCK");
  if (consecutiveLosses >= cfg.maxConsecutiveLosses) return wait("CONSECUTIVE_LOSS_LOCK");
  if (tradesToday >= cfg.maxTradesPerDay) return wait("DAILY_TRADE_LIMIT");

  const option = snapshot.option;
  if (!option || !["CE", "PE"].includes(option.type)) return wait("OPTION_TYPE_NOT_ALLOWED");
  if (typeof option.symbol !== "string" || !/^NSE_NIFTY[A-Z0-9]{5,20}(CE|PE)$/.test(option.symbol) ||
      !option.symbol.endsWith(option.type)) return wait("OPTION_SYMBOL_INVALID");
  if (!finitePositive(option.lotSize) || !Number.isInteger(Number(option.lotSize))) return wait("LOT_SIZE_INVALID");
  if (!finitePositive(option.ask) || !finitePositive(option.bid) || Number(option.ask) < Number(option.bid)) return wait("BID_ASK_INVALID");
  if (Number(option.ask) / Number(option.bid) - 1 > 0.01) return wait("SPREAD_TOO_WIDE");

  const qty = Number(option.lotSize);
  const entry = Number(option.ask);
  const stopLossPct = Number(cfg.stopLossPct);
  const charges = Number(cfg.estimatedCharges);
  const slippage = entry * qty * Number(cfg.adverseSlippagePct);
  const estimatedRisk = roundMoney(entry * qty * stopLossPct + charges + slippage);
  if (!Number.isFinite(estimatedRisk) || estimatedRisk > Number(cfg.maxRiskPerTrade)) {
    return wait("LOT_EXCEEDS_RISK_BUDGET");
  }

  return {
    allowed: true,
    signal: option.type === "CE" ? "BUY CE" : "BUY PE",
    symbol: option.symbol,
    entryPremium: entry,
    quantity: qty,
    targetPremium: roundMoney(entry * 1.3),
    stopLossPremium: roundMoney(entry * (1 - stopLossPct)),
    estimatedRisk,
    orderRouting: "DISABLED",
    mode: "PAPER"
  };
}
