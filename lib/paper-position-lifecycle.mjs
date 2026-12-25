import { assessPaperEntry, calculatePaperNetPnl, DEFAULT_PAPER_LIMITS } from "./paper-risk.mjs";

const positive = value => Number.isFinite(Number(value)) && Number(value) > 0;
const roundMoney = value => Math.round((value + Number.EPSILON) * 100) / 100;
const validNiftySymbol = value => typeof value === "string" && /^NSE_NIFTY[A-Z0-9]{5,20}(CE|PE)$/.test(value);

/**
 * Opens a simulated long-option position only after the existing source,
 * strategy-authorization, freshness, spread and risk gates all pass.
 */
export function openPaperPosition({ snapshot, signal, riskState = {}, limits = DEFAULT_PAPER_LIMITS, nowMs = Date.now() }) {
  if (!snapshot || typeof snapshot !== "object") {
    return { accepted: false, status: "WAIT", reason: "SNAPSHOT_MISSING", orderRouting: "DISABLED" };
  }
  if (snapshot.accepted !== true) {
    return { accepted: false, status: "WAIT", reason: "SNAPSHOT_NOT_ACCEPTED", orderRouting: "DISABLED" };
  }
  if (!["BUY CE", "BUY PE"].includes(signal)) {
    return { accepted: false, status: "WAIT", reason: "PAPER_ENTRY_SIGNAL_INVALID", orderRouting: "DISABLED" };
  }
  const age = Number(nowMs) - Number(snapshot.tsInMillis);
  if (!positive(snapshot.tsInMillis) || !Number.isFinite(age) || age < -1000 || age > Number(limits.maxQuoteAgeMs ?? DEFAULT_PAPER_LIMITS.maxQuoteAgeMs)) {
    return { accepted: false, status: "WAIT", reason: "QUOTE_STALE_OR_FUTURE", orderRouting: "DISABLED" };
  }
  // Risk counters may be supplied separately, but must never overwrite the
  // verified feed, authorization flag, contract, or quote being assessed.
  const safeRiskState = {};
  for (const key of ["dailyNetPnl", "consecutiveLosses", "tradesToday", "positionOpen"]) {
    if (riskState && Object.prototype.hasOwnProperty.call(riskState, key)) safeRiskState[key] = riskState[key];
  }
  const assessed = assessPaperEntry({ ...snapshot, ...safeRiskState }, limits, nowMs);
  if (!assessed.allowed) {
    return { accepted: false, status: "WAIT", reason: assessed.reason, orderRouting: "DISABLED" };
  }
  if (assessed.signal !== signal) {
    return { accepted: false, status: "WAIT", reason: "SIGNAL_CONTRACT_MISMATCH", orderRouting: "DISABLED" };
  }
  return {
    accepted: true,
    status: "OPEN",
    signal,
    orderRouting: "DISABLED",
    position: {
      status: "OPEN",
      symbol: assessed.symbol,
      side: snapshot.option.type,
      entryPremium: assessed.entryPremium,
      quantity: assessed.quantity,
      targetPremium: assessed.targetPremium,
      stopLossPremium: assessed.stopLossPremium,
      entryTimestamp: Number(snapshot.tsInMillis),
      estimatedCharges: Number(limits.estimatedCharges),
      adverseSlippagePct: Number(limits.adverseSlippagePct),
      mode: "PAPER",
      orderRouting: "DISABLED"
    }
  };
}

/**
 * Monitors an already-open long-option paper position using a fresh verified
 * quote. Exit checks intentionally do not require entry authorization: risk
 * reduction must remain possible if new-entry authorization is later paused.
 */
export function monitorPaperPosition({ snapshot, position, nowMs = Date.now(), limits = DEFAULT_PAPER_LIMITS }) {
  const wait = reason => ({ accepted: false, status: "WAIT", reason, orderRouting: "DISABLED" });
  if (!position || position.status !== "OPEN" || !validNiftySymbol(position.symbol) ||
      !["CE", "PE"].includes(position.side) ||
      !positive(position.entryPremium) || !positive(position.quantity) ||
      !positive(position.targetPremium) || !positive(position.stopLossPremium) ||
      !(Number(position.stopLossPremium) < Number(position.entryPremium)) ||
      !(Number(position.entryPremium) < Number(position.targetPremium))) return wait("PAPER_POSITION_INVALID");
  if (!snapshot || snapshot.accepted !== true || snapshot.sourceVerified !== true) return wait("EXIT_QUOTE_NOT_VERIFIED");
  if (snapshot.underlying !== "NIFTY") return wait("EXIT_UNDERLYING_NOT_ALLOWED");
  const age = Number(nowMs) - Number(snapshot.tsInMillis);
  if (!positive(snapshot.tsInMillis) || !Number.isFinite(age) || age < -1000 || age > Number(limits.maxQuoteAgeMs ?? DEFAULT_PAPER_LIMITS.maxQuoteAgeMs)) {
    return wait("EXIT_QUOTE_STALE_OR_FUTURE");
  }
  const option = snapshot.option;
  if (!option || option.type !== position.side || option.symbol !== position.symbol ||
      !positive(option.bid) || !positive(option.ask) || Number(option.bid) > Number(option.ask)) {
    return wait("EXIT_QUOTE_INVALID_OR_CONTRACT_MISMATCH");
  }

  const mid = (Number(option.bid) + Number(option.ask)) / 2;
  const spreadPct = mid > 0 ? (Number(option.ask) - Number(option.bid)) / mid : Infinity;
  if (!Number.isFinite(spreadPct) || spreadPct > 0.01) return wait("EXIT_SPREAD_TOO_WIDE");

  const exitPremium = Number(option.bid);
  const reason = exitPremium >= Number(position.targetPremium)
    ? "TARGET_REACHED"
    : exitPremium <= Number(position.stopLossPremium)
      ? "STOP_LOSS_REACHED"
      : null;
  if (!reason) return { accepted: true, status: "OPEN", reason: "NO_EXIT_TRIGGER", markPremium: exitPremium, orderRouting: "DISABLED" };

  const charges = Number(position.estimatedCharges ?? limits.estimatedCharges ?? 0);
  const slippage = roundMoney(exitPremium * Number(position.quantity) *
    Number(position.adverseSlippagePct ?? limits.adverseSlippagePct ?? 0));
  let netPnl;
  try {
    netPnl = calculatePaperNetPnl({
      entryPremium: Number(position.entryPremium),
      exitPremium,
      quantity: Number(position.quantity),
      charges,
      slippage
    });
  } catch {
    return wait("PAPER_PNL_CALCULATION_INVALID");
  }
  return {
    accepted: true,
    status: "CLOSED",
    reason,
    orderRouting: "DISABLED",
    exit: {
      symbol: position.symbol,
      exitPremium,
      quantity: Number(position.quantity),
      exitTimestamp: Number(snapshot.tsInMillis),
      charges,
      slippage,
      grossPnl: roundMoney((exitPremium - Number(position.entryPremium)) * Number(position.quantity)),
      netPnl,
      outcome: netPnl > 0 ? "WIN" : netPnl < 0 ? "LOSS" : "BREAKEVEN"
    }
  };
}
