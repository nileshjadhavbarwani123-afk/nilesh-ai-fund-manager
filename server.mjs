import http from "node:http";
import { buildGrowwNiftySnapshot } from "./lib/groww-snapshot-service.mjs";
import { buildGrowwNiftyOptionCoverage } from "./lib/groww-option-coverage-service.mjs";
import { toNiftyPaperEngineSnapshot } from "./lib/nifty-paper-snapshot-adapter.mjs";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { buildNiftySnapshot } from "./lib/market-snapshot.mjs";
import { buildDemoMarketInput } from "./lib/demo-market-data.mjs";
import { toNiftyDecisionSnapshot } from "./lib/nifty-decision-adapter.mjs";
import { evaluateNiftyDecision } from "./lib/decision-engine.mjs";
import { createUpstoxMarketDataClient, findUpstoxQuote, normalizeUpstoxQuote } from "./lib/upstox-market-data.mjs";
import { buildUpstoxNiftySnapshot, buildUpstoxNiftyPaperSnapshot, getUpstoxNiftyCandles } from "./lib/upstox-snapshot-service.mjs";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const API = "https://api.groww.in";
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon"
};
const directToken = () => process.env.GROWW_ACCESS_TOKEN || "";
const apiKey = () => process.env.GROWW_API_KEY || "";
const apiSecret = () => process.env.GROWW_API_SECRET || "";
const hasAuthConfig = () => Boolean(directToken() || (apiKey() && apiSecret()));
const authMode = () => directToken() ? "access_token" : (apiKey() && apiSecret() ? "api_key_secret" : "not_configured");
let cachedGrowwToken = "";
let cachedGrowwTokenExpiry = 0;
const getGrowwToken = async () => {
  if (directToken()) return directToken();
  if (!apiKey() || !apiSecret()) return "";
  if (cachedGrowwToken && Date.now() < cachedGrowwTokenExpiry - 60000) return cachedGrowwToken;
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const checksum = createHash("sha256").update(apiSecret() + timestamp).digest("hex");
  const response = await fetch(new URL("/v1/token/api/access", API), {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${apiKey()}`, "X-API-VERSION": "1.0" },
    body: JSON.stringify({ key_type: "approval", checksum, timestamp }),
    signal: AbortSignal.timeout(8000), redirect: "error"
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.token || payload.isActive === false) {
    const error = new Error("GROWW_AUTHENTICATION_FAILED");
    error.status = response.status === 401 || response.status === 403 ? 503 : 502;
    throw error;
  }
  cachedGrowwToken = payload.token;
  const expiry = payload.expiry ? Date.parse(payload.expiry) : NaN;
  cachedGrowwTokenExpiry = Number.isFinite(expiry) ? expiry : Date.now() + 5 * 60 * 60 * 1000;
  return cachedGrowwToken;
};
const entitled = () => process.env.GROWW_LIVE_DATA_ENTITLED === "true";
const upstoxToken = () => process.env.UPSTOX_ANALYTICS_TOKEN || "";
const getUpstoxClient = () => createUpstoxMarketDataClient({ token: upstoxToken() });
const validUpstoxInstrumentKey = value => typeof value === "string" && /^(NSE_INDEX\|Nifty 50|NSE_FO\|[0-9]+)$/.test(value);
const strategyAuthorization = false;
// No server-side paper journal exists until authenticated per-user storage is implemented.
const json = (res, status, data) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(data));
};
const allowedOrigin = (origin, req) => {
  if (!origin) return true;
  const configured = (process.env.APP_ORIGIN || "").split(",").map(v => v.trim()).filter(Boolean);
  // Render terminates TLS before forwarding to Node. Always allow the exact
  // same-origin dashboard request; APP_ORIGIN adds explicitly trusted origins.
  const host = String(req.headers.host || "").trim().toLowerCase();
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const protocol = forwardedProto || (local ? "http" : "");
  const sameOrigin = host && (protocol === "https" || protocol === "http") && origin === protocol + "://" + host;
  return Boolean(sameOrigin) || configured.includes(origin) ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
};
const readBody = async (req) => {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1024 * 1024) throw Object.assign(new Error("BODY_TOO_LARGE"), { status: 413 });
  }
  try { return raw ? JSON.parse(raw) : {}; }
  catch { throw Object.assign(new Error("INVALID_JSON"), { status: 400 }); }
};
const growwFetch = async (pathname, params = {}) => {
  const url = new URL(pathname, API);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await fetch(url, {
    headers: { Accept: "application/json", Authorization: `Bearer ${await getGrowwToken()}`, "X-API-VERSION": "1.0" },
    signal: AbortSignal.timeout(8000), redirect: "error"
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.status === "FAILURE") {
    if (response.status === 403) {
      const error = new Error("GROWW_SUBSCRIPTION_OR_PERMISSION_REQUIRED");
      error.status = 403;
      throw error;
    }
    if (response.status === 401) {
      const error = new Error("GROWW_AUTHENTICATION_FAILED");
      error.status = 503;
      throw error;
    }
    const error = new Error("GROWW_PROVIDER_ERROR");
    error.status = 503;
    throw error;
  }
  return payload.payload || {};
};
const requireLiveData = async () => {
  if (!entitled()) throw Object.assign(new Error("LIVE_DATA_SUBSCRIPTION_REQUIRED"), { status: 403 });
  const accessToken = await getGrowwToken();
  if (!accessToken) throw Object.assign(new Error("GROWW_AUTH_NOT_CONFIGURED"), { status: 503 });
};
const requireAuth = async () => {
  const accessToken = await getGrowwToken();
  if (!accessToken) throw Object.assign(new Error("GROWW_AUTH_NOT_CONFIGURED"), { status: 503 });
};
const validOptionSymbol = value => typeof value === "string" && /^NSE_NIFTY[A-Z0-9]{5,20}(CE|PE)$/.test(value);
const validIsoDay = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const validNumericInput = value =>
  (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
  Number.isFinite(Number(value));
const route = async (req, res, pathname) => {
  if (req.method === "POST" && pathname === "/api/upstox/nifty-candles") {
    const body = await readBody(req);
    const interval = body.interval === undefined ? 5 : Number(body.interval);
    const range = body.range === undefined ? "1W" : body.range;
    if (![1, 5, 10, 15, 30, 60].includes(interval) ||
        !["1D", "1W", "1M", "6M", "1Y", "5Y"].includes(range)) {
      return json(res, 400, { accepted: false, reason: "UPSTOX_CANDLE_REQUEST_INVALID", strategyEligible: false, orderRouting: "DISABLED" });
    }
    const result = await getUpstoxNiftyCandles({ client: getUpstoxClient(), nowMs: Date.now(), interval, range });
    return json(res, result.accepted ? 200 : 502, {
      ...result, strategyEligible: false, strategyAuthorization: false,
      liveOrders: "DISABLED", orderRouting: "DISABLED"
    });
  }
  if (req.method === "POST" && pathname === "/api/upstox/nifty-paper-snapshot") {
    const body = await readBody(req);
    if (body.expiry !== undefined && !validIsoDay(body.expiry)) {
      return json(res, 400, { accepted: false, reason: "UPSTOX_EXPIRY_INVALID", strategyEligible: false, orderRouting: "DISABLED" });
    }
    const result = await buildUpstoxNiftyPaperSnapshot({
      client: getUpstoxClient(), expiry: body.expiry, nowMs: Date.now()
    });
    return json(res, result.accepted ? 200 : 502, {
      ...result, sourceVerified: result.snapshot?.sourceVerified === true,
      strategyEligible: false, strategyAuthorization: false,
      liveOrders: "DISABLED", orderRouting: "DISABLED"
    });
  }
  if (req.method === "POST" && pathname === "/api/upstox/nifty-snapshot") {
    const body = await readBody(req);
    const side = body.side === "PE" ? "PE" : body.side === "CE" ? "CE" : null;
    if (!side || (body.expiry !== undefined && !validIsoDay(body.expiry))) {
      return json(res, 400, { accepted: false, reason: "UPSTOX_SNAPSHOT_REQUEST_INVALID", strategyEligible: false, orderRouting: "DISABLED" });
    }
    const result = await buildUpstoxNiftySnapshot({
      client: getUpstoxClient(), side, expiry: body.expiry, nowMs: Date.now()
    });
    const decisionSnapshot = toNiftyDecisionSnapshot(result);
    const decision = evaluateNiftyDecision(decisionSnapshot, { nowMs: Date.now() });
    return json(res, result.accepted ? 200 : 502, {
      ...result, decision: decision.decision, decisionReason: decision.reason,
      sourceVerified: result.snapshot?.sourceVerified === true,
      strategyEligible: false, strategyAuthorization: false,
      liveOrders: "DISABLED", orderRouting: "DISABLED"
    });
  }
  if (req.method === "GET" && pathname === "/api/upstox/status") {
    return json(res, 200, {
      provider: "upstox", configured: Boolean(upstoxToken()),
      authCheck: upstoxToken() ? "TOKEN_PRESENT_PROVIDER_CHECK_PENDING" : "MISSING",
      marketDataAccess: "READ_ONLY_ANALYTICS_TOKEN",
      strategyAuthorization: false, liveOrders: "DISABLED", orderRouting: "DISABLED"
    });
  }
  if (req.method === "POST" && pathname === "/api/upstox/option-contracts") {
    const client = getUpstoxClient();
    const data = await client.getOptionContracts();
    if (!Array.isArray(data)) return json(res, 502, { accepted: false, reason: "UPSTOX_CONTRACTS_INVALID", orderRouting: "DISABLED" });
    const rows = data.filter(row => row && row.exchange === "NSE" && row.segment === "NSE_FO" &&
      (row.underlying_symbol ?? row.name) === "NIFTY" && ["CE", "PE"].includes(row.instrument_type) &&
      typeof row.instrument_key === "string" && validUpstoxInstrumentKey(row.instrument_key) &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.expiry || "") && Number(row.strike_price) > 0 &&
      Number.isInteger(Number(row.lot_size)) && Number(row.lot_size) > 0);
    const expiries = [...new Set(rows.map(row => row.expiry))].sort();
    return json(res, 200, {
      accepted: rows.length > 0, provider: "upstox", underlying: "NIFTY",
      expiries, defaultExpiry: expiries[0] || null,
      contractCount: rows.length,
      contracts: rows.map(row => ({
        instrumentKey: row.instrument_key, tradingSymbol: row.trading_symbol,
        expiry: row.expiry, side: row.instrument_type, strike: Number(row.strike_price),
        lotSize: Number(row.lot_size), tickSize: Number(row.tick_size)
      })),
      dataType: "CONTRACT_REFERENCE_NOT_LIVE_PRICES",
      strategyEligible: false, orderRouting: "DISABLED"
    });
  }
  if (req.method === "POST" && pathname === "/api/upstox/option-chain") {
    const body = await readBody(req);
    if (!validIsoDay(body.expiry)) return json(res, 400, { accepted: false, reason: "UPSTOX_EXPIRY_INVALID", orderRouting: "DISABLED" });
    const data = await getUpstoxClient().getOptionChain({ expiry: body.expiry });
    if (!Array.isArray(data) || !data.length) return json(res, 502, { accepted: false, reason: "UPSTOX_OPTION_CHAIN_EMPTY", orderRouting: "DISABLED" });
    const spot = Number(data[0]?.underlying_spot_price);
    const rows = data.filter(row => Number.isFinite(Number(row?.strike_price)) && row.call_options && row.put_options)
      .sort((a,b) => Math.abs(Number(a.strike_price)-spot)-Math.abs(Number(b.strike_price)-spot));
    const nearest = rows.slice(0, 3);
    return json(res, 200, {
      accepted: Number.isFinite(spot) && spot > 0 && nearest.length > 0,
      provider: "upstox", underlying: "NIFTY", expiry: body.expiry,
      underlyingSpotPrice: Number.isFinite(spot) && spot > 0 ? spot : null,
      strikeCount: rows.length,
      atmContracts: nearest.map(row => ({
        strike: Number(row.strike_price),
        CE: { instrumentKey: row.call_options.instrument_key, marketData: row.call_options.market_data, greeks: row.call_options.option_greeks },
        PE: { instrumentKey: row.put_options.instrument_key, marketData: row.put_options.market_data, greeks: row.put_options.option_greeks }
      })),
      dataType: "LIVE_OPTION_CHAIN_RESPONSE_REQUIRES_TIMESTAMPED_FULL_QUOTES_FOR_FRESHNESS",
      strategyEligible: false, orderRouting: "DISABLED"
    });
  }
  if (req.method === "POST" && pathname === "/api/upstox/quotes") {
    const body = await readBody(req);
    if (!Array.isArray(body.instrumentKeys) || body.instrumentKeys.length < 1 || body.instrumentKeys.length > 50 ||
        body.instrumentKeys.some(key => !validUpstoxInstrumentKey(key))) {
      return json(res, 400, { accepted: false, reason: "UPSTOX_INSTRUMENT_KEYS_INVALID", orderRouting: "DISABLED" });
    }
    const data = await getUpstoxClient().getFullQuotes({ instrumentKeys: body.instrumentKeys });
    const quotes = body.instrumentKeys.map(instrumentKey => {
      const raw = findUpstoxQuote(data, instrumentKey);
      const normalized = normalizeUpstoxQuote(raw, { requireDepth: !instrumentKey.startsWith("NSE_INDEX|") });
      return normalized ? { instrumentKey, ...normalized } : null;
    });
    const complete = quotes.every(Boolean);
    return json(res, complete ? 200 : 422, {
      accepted: complete,
      provider: "upstox",
      quotes: complete ? quotes : [],
      missingOrStaleCount: quotes.filter(row => !row).length,
      reason: complete ? null : "UPSTOX_QUOTES_MISSING_REQUIRED_PRICE_DEPTH_OR_EXCHANGE_TIMESTAMP",
      dataType: "READ_ONLY_FULL_MARKET_QUOTES",
      strategyEligible: false, orderRouting: "DISABLED"
    });
  }
  if (req.method === "GET" && pathname === "/api/demo/snapshot") {
    const url = new URL(req.url || "/", "http://localhost");
    const direction = url.searchParams.get("direction") || "BULLISH";
    try {
      const input = buildDemoMarketInput({ nowMs: Date.now(), direction });
      const snapshot = buildNiftySnapshot(input, { nowMs: Date.now(), maxAgeMs: 5000 });
      return json(res, 200, {
        status: "DEMO_ONLY",
        decision: "WAIT",
        reason: "SYNTHETIC_DATA_CANNOT_AUTHORIZE_STRATEGY",
        dataSource: input.dataSource,
        sourceVerified: false,
        strategyEligible: false,
        orderRouting: "DISABLED",
        snapshot: { ...snapshot, sourceVerified: false, strategyEligible: false, orderRouting: "DISABLED" }
      });
    } catch (error) {
      return json(res, 400, { status: "WAIT", reason: error.message === "DEMO_INPUT_INVALID" ? error.message : "DEMO_REQUEST_INVALID", sourceVerified: false, strategyEligible: false, orderRouting: "DISABLED" });
    }
  }
  if (req.method === "GET" && pathname === "/health") {
    return json(res, 200, { status: "ok", app: "NILESH AI Fund Manager", release: "Round 220", mode: "read-only-groww-adapter", liveOrders: "DISABLED" });
  }
  if (req.method === "POST" && pathname === "/api/snapshot/validate") {
    const body = await readBody(req);
    const snapshot = buildNiftySnapshot(body, { nowMs: Date.now(), maxAgeMs: 5000 });
    // This endpoint validates structure only. Client-supplied payloads are never
    // represented as provider-authenticated or strategy-authorized market data.
    return json(res, snapshot.accepted ? 200 : 422, {
      ...snapshot,
      status: snapshot.accepted ? "READY_UNVERIFIED_SOURCE" : "WAIT",
      sourceVerified: false,
      strategyEligible: false,
      orderRouting: "DISABLED"
    });
  }
  if (req.method === "GET" && pathname === "/api/groww/status") {
    let authCheck = "MISSING";
    let authError = null;
    if (hasAuthConfig()) {
      if (directToken()) {
        // A supplied access token is only syntactically present here; provider acceptance
        // is confirmed by the first authorized market-data request, never by env presence.
        authCheck = "TOKEN_PRESENT_UNVERIFIED";
      } else {
        try {
          await getGrowwToken();
          authCheck = "TOKEN_READY";
        } catch (error) {
          authCheck = "AUTH_FAILED";
          authError = ["GROWW_AUTHENTICATION_FAILED", "GROWW_PROVIDER_ERROR"].includes(error.message)
            ? error.message : "GROWW_AUTHENTICATION_FAILED";
        }
      }
    }
    const ready = authCheck === "TOKEN_READY";
    return json(res, 200, {
      status: ready && entitled() ? "CONFIGURED_READ_ONLY" : "WAIT",
      configured: hasAuthConfig(), authMode: authMode(), authCheck, authError,
      liveDataEntitled: entitled(), strategyAuthorization,
      orderRouting: "DISABLED"
    });
  }
  if (req.method === "GET" && pathname === "/api/groww/snapshot-capabilities") {
    return json(res, 200, {
      status: "WAIT",
      underlying: "NIFTY",
      requiredSnapshotFields: ["tsInMillis", "ltp", "ema9", "ema21", "vwap", "rsi", "momentum", "options"],
      providerSources: {
        underlyingQuote: { endpoint: "/v1/live-data/quote", provides: ["last_price", "last_trade_time"], freshnessLimitMs: 5000 },
        optionChain: { endpoint: "/v1/option-chain/exchange/NSE/underlying/NIFTY", provides: ["ltp", "open_interest", "volume", "greeks"], requiresPerContractQuoteFor: ["bid", "ask", "last_trade_time"] },
        historicalCandles: { endpoint: "/v1/historical/candles", requiredFor: ["ema9", "ema21", "vwap", "rsi", "momentum"] },
        contractReference: { requiredFor: ["lotSize", "tickSize", "exchangeToken"] }
      },
      snapshotAssembler: "IMPLEMENTED_READ_ONLY",
      optionCoverageService: "IMPLEMENTED_READ_ONLY",
      optionCoverageEndpoint: "/api/groww/nifty-option-coverage",
      paperEngineIntegration: "CONNECTED_REVIEW_ONLY",
      paperSnapshotEndpoint: "/api/groww/nifty-paper-snapshot",
      paperEngineHandoff: "EXPLICIT_DASHBOARD_CLICK_ONLY",
      paperOptionCoverage: {
        currentGrowwSnapshot: "COMBINED_VERIFIED_3_CE_3_PE",
        legacySingleContractEndpoint: "/api/groww/nifty-snapshot",
        requiredByBrowserPaperEngine: { minimumCE: 3, minimumPE: 3, totalMinimum: 6 },
        requiredOptionFields: ["symbol", "type", "strike", "expiry", "bid", "ask", "ltp", "volume", "oi", "oiChange", "iv", "delta", "thetaPerDay", "lotSize"]
      },
      blockers: [
        "Live snapshots require successful Groww authentication and an active live-data entitlement.",
        "The provider snapshot must pass fresh quote, option-chain, historical-candle and instrument-reference validation.",
        "The combined paper snapshot endpoint maps a verified NIFTY indicator snapshot and exactly 3 CE + 3 PE timestamped quotes into the browser paper-engine contract; the dashboard calls the paper engine only after an explicit user click.",
        "Strategy authorization remains disabled; provider verification and paper snapshot acceptance do not authorize live orders or automatic entries.",
        "Strategy authorization is deliberately disabled; provider verification alone cannot authorize a BUY or EXIT decision.",
        "Authenticated per-user cloud journal storage is not enabled; paper records remain browser-local and require user-managed backup."
      ],
      strategyAuthorization,
      strategyEligible: false,
      orderRouting: "DISABLED"
    });
  }
  if (pathname === "/api/paper/journal" && (req.method === "GET" || req.method === "POST")) {
    // Public shared journal storage is disabled until authenticated per-user isolation exists.
    return json(res, 503, {
      status: "WAIT",
      reason: "PAPER_SYNC_DISABLED_AUTH_REQUIRED",
      storage: "BROWSER_LOCAL_ONLY",
      persistenceWarning: "Keep a verified JSON backup outside this browser. Cloud sync requires authenticated per-user storage.",
      liveTradingAuthorized: false,
      orderRouting: "DISABLED"
    });
  }
  if (req.method !== "POST") return false;
  if (!["/api/groww/underlying-quote", "/api/groww/ltp", "/api/groww/quote", "/api/groww/option-chain", "/api/groww/expiries", "/api/groww/nifty-option-coverage", "/api/groww/nifty-snapshot", "/api/groww/nifty-paper-snapshot"].includes(pathname)) return false;
  const body = await readBody(req);
  if (pathname === "/api/groww/expiries") {
    await requireAuth();
    const nowIndia = new Date(Date.now() + 330 * 60 * 1000);
    const year = body.year === undefined ? nowIndia.getUTCFullYear() : Number(body.year);
    const month = body.month === undefined ? nowIndia.getUTCMonth() + 1 : Number(body.month);
    if (!Number.isInteger(year) || year < nowIndia.getUTCFullYear() || year > nowIndia.getUTCFullYear() + 1 ||
        !Number.isInteger(month) || month < 1 || month > 12) {
      return json(res, 400, { accepted: false, reason: "INVALID_EXPIRY_RANGE" });
    }
    const data = await growwFetch("/v1/historical/expiries", { exchange: "NSE", underlying_symbol: "NIFTY", year, month });
    const today = nowIndia.toISOString().slice(0, 10);
    const expiries = Array.isArray(data.expiries) ? [...new Set(data.expiries.filter(v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= today))].sort() : [];
    return json(res, 200, { accepted: expiries.length > 0, underlying: "NIFTY", year, month, expiries, defaultExpiry: expiries[0] || null, dataType: "HISTORICAL_EXPIRY_REFERENCE_NOT_LIVE_MARKET_DATA", strategyEligible: false, orderRouting: "DISABLED" });
  }
  await requireLiveData();

  if (pathname === "/api/groww/nifty-option-coverage") {
    if (typeof body.expiry !== "string" || !validIsoDay(body.expiry)) {
      return json(res, 400, { accepted: false, reason: "INVALID_OPTION_COVERAGE_EXPIRY", strategyEligible: false, orderRouting: "DISABLED" });
    }
    const result = await buildGrowwNiftyOptionCoverage({
      expiry: body.expiry,
      nowMs: Date.now(),
      providerVerification: { provider: "groww", authenticated: true, liveDataEntitled: true },
      getOptionChain: ({ expiry }) => growwFetch("/v1/option-chain/exchange/NSE/underlying/NIFTY", { expiry_date: expiry }),
      getOptionQuote: ({ tradingSymbol }) => growwFetch("/v1/live-data/quote", {
        exchange: "NSE", segment: "FNO", trading_symbol: tradingSymbol
      }),
      getInstrumentCsv: async () => {
        const response = await fetch("https://growwapi-assets.groww.in/instruments/instrument.csv", {
          headers: { Accept: "text/csv" }, signal: AbortSignal.timeout(10000), redirect: "error"
        });
        if (!response.ok) throw new Error("GROWW_INSTRUMENT_CSV_UNAVAILABLE");
        const csv = await response.text();
        if (csv.length > 25 * 1024 * 1024) throw new Error("GROWW_INSTRUMENT_CSV_TOO_LARGE");
        return csv;
      }
    });
    return json(res, result.accepted ? 200 : 502, {
      ...result,
      status: result.accepted ? "OPTION_COVERAGE_READY_REVIEW_ONLY" : "WAIT",
      strategyEligible: false,
      orderRouting: "DISABLED"
    });
  }
  if (pathname === "/api/groww/nifty-snapshot") {
    if (!["CE", "PE"].includes(body.side) || typeof body.expiry !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.expiry)) {
      return json(res, 400, { accepted: false, reason: "INVALID_SNAPSHOT_REQUEST", strategyEligible: false, orderRouting: "DISABLED" });
    }
    const result = await buildGrowwNiftySnapshot({
      side: body.side,
      expiry: body.expiry,
      providerVerification: { provider: "groww", authenticated: true, liveDataEntitled: true },
      getUnderlyingQuote: () => growwFetch("/v1/live-data/quote", { exchange: "NSE", segment: "CASH", trading_symbol: "NIFTY" }),
      getOptionChain: async ({ expiry, side }) => {
        const data = await growwFetch("/v1/option-chain/exchange/NSE/underlying/NIFTY", { expiry_date: expiry });
        const strikes = data.strikes && typeof data.strikes === "object" ? data.strikes : {};
        const underlyingPrice = Number(data.underlying_ltp);
        const available = Object.entries(strikes).map(([key, value]) => ({
          strike: Number(key), leg: value?.[side]
        })).filter(item => Number.isFinite(item.strike) && item.leg &&
          typeof item.leg.trading_symbol === "string" && item.leg.trading_symbol.length > 0);
        if (!Number.isFinite(underlyingPrice) || underlyingPrice <= 0 || !available.length) {
          return { accepted: false, reason: "EMPTY_OR_INVALID_OPTION_CHAIN" };
        }
        available.sort((a, b) => Math.abs(a.strike - underlyingPrice) - Math.abs(b.strike - underlyingPrice));
        const selected = available[0];
        const exchangeSymbol = selected.leg.trading_symbol.startsWith("NSE_")
          ? selected.leg.trading_symbol : "NSE_" + selected.leg.trading_symbol;
        return validOptionSymbol(exchangeSymbol)
          ? { accepted: true, selectedOption: { side, strike: selected.strike, exchangeSymbol } }
          : { accepted: false, reason: "PROVIDER_RETURNED_INVALID_OPTION_SYMBOL" };
      },
      getHistoricalCandles: async ({ growwSymbol, exchange, segment, interval }) => {
        const end = Math.floor(Date.now() / 1000);
        return growwFetch("/v1/historical/candles", {
          exchange, segment, groww_symbol: growwSymbol,
          start_time: end - 3 * 60 * 60, end_time: end, candle_interval: interval
        });
      },
      getOptionQuote: ({ tradingSymbol }) => growwFetch("/v1/live-data/quote", {
        exchange: "NSE", segment: "FNO", trading_symbol: tradingSymbol
      }),
      getInstrumentCsv: async () => {
        const response = await fetch("https://growwapi-assets.groww.in/instruments/instrument.csv", {
          headers: { Accept: "text/csv" }, signal: AbortSignal.timeout(10000), redirect: "error"
        });
        if (!response.ok) throw new Error("GROWW_INSTRUMENT_CSV_UNAVAILABLE");
        const csv = await response.text();
        if (csv.length > 25 * 1024 * 1024) throw new Error("GROWW_INSTRUMENT_CSV_TOO_LARGE");
        return csv;
      }
    });
    // Connect the verified snapshot assembler to the decision engine. The adapter
    // deliberately keeps strategyEligible=false, so provider data alone can only WAIT.
    const decisionSnapshot = toNiftyDecisionSnapshot(result);
    const decision = evaluateNiftyDecision(decisionSnapshot, { nowMs: Date.now() });
    return json(res, result.accepted ? 200 : 502, {
      ...result,
      sourceVerified: result.snapshot?.sourceVerified === true,
      decision: decision.decision,
      decisionReason: decision.reason,
      decisionSnapshotAccepted: decisionSnapshot.accepted === true,
      strategyEligible: false,
      strategyAuthorization,
      liveOrders: "DISABLED",
      orderRouting: "DISABLED"
    });
  }


  if (pathname === "/api/groww/nifty-paper-snapshot") {
    if (![ "CE", "PE" ].includes(body.side) || typeof body.expiry !== "string" || !validIsoDay(body.expiry)) {
      return json(res, 400, { accepted: false, reason: "INVALID_PAPER_SNAPSHOT_REQUEST", strategyEligible: false, orderRouting: "DISABLED" });
    }
    const providerVerification = { provider: "groww", authenticated: true, liveDataEntitled: true };
    const getInstrumentCsv = async () => {
      const response = await fetch("https://growwapi-assets.groww.in/instruments/instrument.csv", {
        headers: { Accept: "text/csv" }, signal: AbortSignal.timeout(10000), redirect: "error"
      });
      if (!response.ok) throw new Error("GROWW_INSTRUMENT_CSV_UNAVAILABLE");
      const csv = await response.text();
      if (csv.length > 25 * 1024 * 1024) throw new Error("GROWW_INSTRUMENT_CSV_TOO_LARGE");
      return csv;
    };
    const getRawChain = expiry => growwFetch("/v1/option-chain/exchange/NSE/underlying/NIFTY", { expiry_date: expiry });
    const getOptionQuote = ({ tradingSymbol }) => growwFetch("/v1/live-data/quote", {
      exchange: "NSE", segment: "FNO", trading_symbol: tradingSymbol
    });
    const getHistoricalCandles = async ({ growwSymbol, exchange, segment, interval }) => {
      const end = Math.floor(Date.now() / 1000);
      return growwFetch("/v1/historical/candles", {
        exchange, segment, groww_symbol: growwSymbol,
        start_time: end - 3 * 60 * 60, end_time: end, candle_interval: interval
      });
    };
    const [underlyingAssembly, optionCoverage] = await Promise.all([
      buildGrowwNiftySnapshot({
        side: body.side, expiry: body.expiry, providerVerification,
        getUnderlyingQuote: () => growwFetch("/v1/live-data/quote", {
          exchange: "NSE", segment: "CASH", trading_symbol: "NIFTY"
        }),
        getOptionChain: async ({ expiry, side }) => {
          const data = await getRawChain(expiry);
          const strikes = data.strikes && typeof data.strikes === "object" ? data.strikes : {};
          const underlyingPrice = Number(data.underlying_ltp);
          const available = Object.entries(strikes).map(([key, value]) => ({
            strike: Number(key), leg: value?.[side]
          })).filter(item => Number.isFinite(item.strike) && item.leg &&
            typeof item.leg.trading_symbol === "string" && item.leg.trading_symbol.length > 0);
          if (!Number.isFinite(underlyingPrice) || underlyingPrice <= 0 || !available.length) {
            return { accepted: false, reason: "EMPTY_OR_INVALID_OPTION_CHAIN" };
          }
          available.sort((a, b) => Math.abs(a.strike - underlyingPrice) - Math.abs(b.strike - underlyingPrice));
          const selected = available[0];
          const exchangeSymbol = selected.leg.trading_symbol.startsWith("NSE_")
            ? selected.leg.trading_symbol : "NSE_" + selected.leg.trading_symbol;
          return validOptionSymbol(exchangeSymbol)
            ? { accepted: true, selectedOption: { side, strike: selected.strike, exchangeSymbol } }
            : { accepted: false, reason: "PROVIDER_RETURNED_INVALID_OPTION_SYMBOL" };
        },
        getHistoricalCandles, getOptionQuote, getInstrumentCsv
      }),
      buildGrowwNiftyOptionCoverage({
        expiry: body.expiry, providerVerification,
        getOptionChain: ({ expiry }) => getRawChain(expiry),
        getOptionQuote, getInstrumentCsv
      })
    ]);
    const combined = toNiftyPaperEngineSnapshot(underlyingAssembly, optionCoverage, { nowMs: Date.now() });
    return json(res, combined.accepted ? 200 : 502, {
      ...combined,
      status: combined.accepted ? "PAPER_SNAPSHOT_READY_REQUIRES_USER_REVIEW" : "WAIT",
      source: "GROWW_VERIFIED_UNDERLYING_AND_3_CE_3_PE_QUOTES",
      strategyEligible: false,
      strategyAuthorization: false,
      liveOrders: "DISABLED",
      orderRouting: "DISABLED"
    });
  }

  if (pathname === "/api/groww/underlying-quote") {
    const data = await growwFetch("/v1/live-data/quote", { exchange: "NSE", segment: "CASH", trading_symbol: "NIFTY" });
    const ltp = Number(data.last_price);
    const eventTime = Number(data.last_trade_time);
    const ageMs = Number.isFinite(eventTime) && eventTime > 0 ? Date.now() - eventTime : null;
    const valid = Number.isFinite(ltp) && ltp > 0 && ageMs !== null && ageMs >= -1000 && ageMs <= 5000;
    return json(res, 200, {
      accepted: valid, underlying: "NIFTY",
      reason: valid ? null : "STALE_OR_INVALID_UNDERLYING_QUOTE",
      ltp: Number.isFinite(ltp) && ltp > 0 ? ltp : null,
      providerEventTime: Number.isFinite(eventTime) && eventTime > 0 ? eventTime : null,
      ageMs: Number.isFinite(ageMs) ? Math.max(0, ageMs) : null,
      strategyEligible: false, orderRouting: "DISABLED"
    });
  }

  if (pathname === "/api/groww/ltp") {
    if (!validOptionSymbol(body.exchangeSymbol)) return json(res, 400, { accepted: false, reason: "INVALID_NIFTY_OPTION_SYMBOL" });
    const data = await growwFetch("/v1/live-data/ltp", { segment: "FNO", exchange_symbols: body.exchangeSymbol });
    const ltp = data[body.exchangeSymbol];
    if (typeof ltp !== "number" || !Number.isFinite(ltp) || ltp <= 0) return json(res, 502, { accepted: false, reason: "INVALID_PROVIDER_LTP" });
    return json(res, 200, { accepted: true, ltp, timestamp: Date.now(), timestampType: "server_received_at_not_exchange_event_time", strategyEligible: false });
  }

  if (pathname === "/api/groww/quote") {
    if (!validOptionSymbol(body.exchangeSymbol)) return json(res, 400, { accepted: false, reason: "INVALID_NIFTY_OPTION_SYMBOL" });
    const data = await growwFetch("/v1/live-data/quote", { exchange: "NSE", segment: "FNO", trading_symbol: body.exchangeSymbol.replace(/^NSE_/, "") });
    const bid = Number(data.bid_price ?? data.depth?.buy?.[0]?.price);
    const ask = Number(data.offer_price ?? data.depth?.sell?.[0]?.price);
    const lastPrice = Number(data.last_price);
    const eventTime = Number(data.last_trade_time);
    const ageMs = Number.isFinite(eventTime) && eventTime > 0 ? Math.max(0, Date.now() - eventTime) : null;
    const mid = (bid + ask) / 2;
    const spreadPct = mid > 0 ? ((ask - bid) / mid) * 100 : null;
    const valid = [bid, ask, lastPrice].every(v => Number.isFinite(v) && v > 0) &&
      bid <= ask && ageMs !== null && ageMs <= 3000 &&
      Number.isFinite(spreadPct) && spreadPct >= 0 && spreadPct <= 5;
    return json(res, 200, {
      accepted: valid, reason: valid ? null : "STALE_OR_INVALID_PROVIDER_QUOTE",
      quote: { bid, ask, lastPrice }, ageMs, spreadPct,
      providerEventTime: Number.isFinite(eventTime) ? eventTime : null,
      timestampType: "groww_last_trade_time", strategyEligible: false
    });
  }

  if (pathname === "/api/groww/option-chain") {
    if (typeof body.expiry !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.expiry)) return json(res, 400, { accepted: false, reason: "INVALID_EXPIRY" });
    const side = body.side === "CE" || body.side === "PE" ? body.side : null;
    const data = await growwFetch("/v1/option-chain/exchange/NSE/underlying/NIFTY", { expiry_date: body.expiry });
    const strikes = data.strikes && typeof data.strikes === "object" ? data.strikes : {};
    const strikeEntries = Object.entries(strikes).map(([key, value]) => ({ strike: Number(key), legs: value }))
      .filter(item => Number.isFinite(item.strike) && item.legs && typeof item.legs === "object");
    const strikeCount = strikeEntries.length;
    const underlyingPrice = Number(data.underlying_ltp);
    const base = {
      accepted: strikeCount > 0 && Number.isFinite(underlyingPrice) && underlyingPrice > 0,
      strikeCount, underlyingPrice, expiry: body.expiry,
      reason: strikeCount > 0 ? null : "EMPTY_OR_INVALID_OPTION_CHAIN",
      strategyEligible: false
    };
    if (!side || !base.accepted) return json(res, 200, base);
    const available = strikeEntries.map(item => ({ strike: item.strike, leg: item.legs[side] }))
      .filter(item => item.leg && typeof item.leg === "object" &&
        typeof item.leg.trading_symbol === "string" && item.leg.trading_symbol.length > 0);
    if (!available.length) return json(res, 200, { ...base, accepted: false, reason: "NO_VALID_OPTION_CONTRACT_FOR_SIDE" });
    available.sort((a, b) => Math.abs(a.strike - underlyingPrice) - Math.abs(b.strike - underlyingPrice));
    const selected = available[0];
    const exchangeSymbol = selected.leg.trading_symbol.startsWith("NSE_")
      ? selected.leg.trading_symbol : "NSE_" + selected.leg.trading_symbol;
    if (!validOptionSymbol(exchangeSymbol)) return json(res, 200, { ...base, accepted: false, reason: "PROVIDER_RETURNED_INVALID_OPTION_SYMBOL" });
    const ltp = Number(selected.leg.ltp);
    return json(res, 200, {
      ...base,
      selectedOption: { side, strike: selected.strike, exchangeSymbol, ltp: Number.isFinite(ltp) && ltp > 0 ? ltp : null },
      selection: "NEAREST_AVAILABLE_ATM_STRIKE",
      strategyEligible: false,
      reason: null
    });
  }
  return false;
};

const server = http.createServer(async (req, res) => {
  const requestStartedAt = Date.now();
  res.on("finish", () => {
    const requestPath = new URL(req.url || "/", "http://localhost").pathname;
    if (requestPath.startsWith("/api/")) {
      console.info("API request", {
        method: req.method, path: requestPath, status: res.statusCode,
        durationMs: Date.now() - requestStartedAt
      });
    }
  });
  const origin = req.headers.origin;
  if (!allowedOrigin(origin, req)) {
    // Safe diagnostics only: never log cookies, credentials, request bodies or tokens.
    // This makes reverse-proxy/origin mismatches diagnosable from host logs.
    console.warn("Rejected browser origin", {
      origin: String(origin),
      host: String(req.headers.host || ""),
      forwardedHost: String(req.headers["x-forwarded-host"] || ""),
      forwardedProto: String(req.headers["x-forwarded-proto"] || "")
    });
    return json(res, 403, { error: "ORIGIN_NOT_ALLOWED" });
  }
  if (origin) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "Origin");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    res.setHeader("access-control-allow-headers", "Content-Type");
  }
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  try {
    const pathname = new URL(req.url || "/", "http://localhost").pathname;
    const handled = await route(req, res, pathname);
    if (handled !== false) return;
    if (req.method !== "GET") return json(res, 405, { error: "METHOD_NOT_ALLOWED" });
    const requested = pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
    const resolved = path.resolve(ROOT, "." + requested);
    if (!resolved.startsWith(ROOT + path.sep) && resolved !== ROOT) return json(res, 403, { error: "FORBIDDEN" });
    const info = await stat(resolved);
    if (!info.isFile()) return json(res, 404, { error: "NOT_FOUND" });
    const body = await readFile(resolved);
    res.writeHead(200, { "content-type": MIME[path.extname(resolved).toLowerCase()] || "application/octet-stream", "x-content-type-options": "nosniff", "cache-control": (path.basename(resolved) === "index.html" || path.basename(resolved) === "sw.js") ? "no-cache" : "public, max-age=3600" });
    res.end(body);
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 502;
    const safeReasons = new Set([
      "GROWW_AUTH_NOT_CONFIGURED", "GROWW_AUTHENTICATION_FAILED", "LIVE_DATA_SUBSCRIPTION_REQUIRED",
      "GROWW_SUBSCRIPTION_OR_PERMISSION_REQUIRED", "GROWW_PROVIDER_ERROR",
      "UPSTOX_TOKEN_NOT_CONFIGURED", "UPSTOX_AUTH_OR_PERMISSION_FAILED", "UPSTOX_NETWORK_ERROR",
      "UPSTOX_PROVIDER_ERROR", "UPSTOX_INVALID_RESPONSE", "UPSTOX_DATA_MISSING",
      "UPSTOX_PROVIDER_REJECTED", "UPSTOX_CANDLE_HISTORY_INSUFFICIENT_OR_INVALID",
      "UPSTOX_CANDLE_HISTORY_STALE", "UPSTOX_PAPER_SNAPSHOT_PROVIDER_ERROR",
      "UPSTOX_SNAPSHOT_PROVIDER_ERROR", "BODY_TOO_LARGE", "INVALID_JSON"
    ]);
    const safeReason = safeReasons.has(error.message) ? error.message : "GROWW_REQUEST_FAILED";
    console.error("API request failed", { method: req.method, path: new URL(req.url || "/", "http://localhost").pathname, status, reason: safeReason });
    if (!res.headersSent) json(res, status, { error: safeReason, accepted: false, orderRouting: "DISABLED" });
    else res.destroy();
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`NILESH AI Fund Manager Round 220 read-only backend listening on ${PORT}; live orders disabled`);
});
