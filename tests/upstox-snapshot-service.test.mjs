import test from "node:test";
import assert from "node:assert/strict";
import { buildUpstoxNiftySnapshot, buildUpstoxNiftyPaperSnapshot, getUpstoxNiftyCandles } from "../lib/upstox-snapshot-service.mjs";

test("builds a verified read-only NIFTY snapshot from mocked Upstox quotes and candles", async () => {
  const nowMs = Date.parse("2026-12-27T10:00:00+05:30");
  const expiry = "2026-12-31";
  const candleRows = Array.from({ length: 24 }, (_, i) => {
    const close = 26000 + i * 2;
    const time = new Date(nowMs - (24 - i) * 5 * 60_000).toISOString();
    return [time, close - 1, close + 2, close - 2, close, 1000, 0];
  });
  const client = {
    async getOptionContracts() {
      return [
        { exchange: "NSE", segment: "NSE_FO", name: "NIFTY", instrument_type: "CE",
          instrument_key: "NSE_FO|12345", expiry, strike_price: 26000, lot_size: 65, tick_size: 0.05,
          trading_symbol: "NIFTY 26000 CE 31 DEC 26" },
        { exchange: "NSE", segment: "NSE_FO", name: "NIFTY", instrument_type: "PE",
          instrument_key: "NSE_FO|12346", expiry, strike_price: 26000, lot_size: 65, tick_size: 0.05,
          trading_symbol: "NIFTY 26000 PE 31 DEC 26" }
      ];
    },
    async getOptionChain() {
      return [{ expiry, underlying_spot_price: 26010, strike_price: 26000,
        call_options: { instrument_key: "NSE_FO|12345" },
        put_options: { instrument_key: "NSE_FO|12346" } }];
    },
    async getFullQuotes() {
      const timestamp = new Date(nowMs - 500).toISOString();
      return {
        "NSE_INDEX:Nifty 50": { instrument_token: "NSE_INDEX|Nifty 50", timestamp, last_price: 26010 },
        "NSE_FO:NIFTY 26000 CE": { instrument_token: "NSE_FO|12345", timestamp, last_price: 120,
          depth: { buy: [{ price: 119.9 }], sell: [{ price: 120.1 }] }, volume: 5000, oi: 100000 }
      };
    },
    async getIntradayCandles() { return { candles: candleRows }; }
  };
  const result = await buildUpstoxNiftySnapshot({ client, side: "CE", expiry, nowMs });
  assert.equal(result.accepted, true, result.reason);
  assert.equal(result.snapshot.sourceVerified, true);
  assert.equal(result.snapshot.options[0].side, "CE");
  assert.equal(result.strategyEligible, false);
  assert.equal(result.orderRouting, "DISABLED");
});

test("resolves Upstox quote rows by instrument_key identity as well as instrument_token", async () => {
  const nowMs = Date.parse("2026-12-27T10:00:00+05:30");
  const expiry = "2026-12-31";
  const candles = Array.from({ length: 24 }, (_, i) => {
    const close = 26000 + i * 2;
    return [new Date(nowMs - (24 - i) * 5 * 60_000).toISOString(), close - 1, close + 2, close - 2, close, 1000, 0];
  });
  const contracts = [
    { exchange:"NSE",segment:"NSE_FO",name:"NIFTY",instrument_type:"CE",instrument_key:"NSE_FO|12345",expiry,strike_price:26000,lot_size:65,tick_size:0.05 },
    { exchange:"NSE",segment:"NSE_FO",name:"NIFTY",instrument_type:"PE",instrument_key:"NSE_FO|12346",expiry,strike_price:26000,lot_size:65,tick_size:0.05 }
  ];
  const stamp = new Date(nowMs - 500).toISOString();
  const quotes = {
    index: { instrument_key:"NSE_INDEX|Nifty 50",timestamp:stamp,last_price:26010 },
    option: { instrument_key:"NSE_FO|12345",timestamp:stamp,last_price:120,depth:{buy:[{price:119.9}],sell:[{price:120.1}]},volume:5000,oi:100000 }
  };
  const client = {
    async getOptionContracts(){return contracts;},
    async getOptionChain(){return [{expiry,underlying_spot_price:26010,strike_price:26000,call_options:{instrument_key:"NSE_FO|12345"},put_options:{instrument_key:"NSE_FO|12346"}}];},
    async getFullQuotes(){return quotes;},
    async getIntradayCandles(){return {candles};}
  };
  const result = await buildUpstoxNiftySnapshot({client,side:"CE",expiry,nowMs});
  assert.equal(result.accepted,true,result.reason);
});

test("rejects an Upstox snapshot when a fresh timestamped option quote is missing", async () => {
  const nowMs = Date.parse("2026-12-27T10:00:00+05:30");
  const client = {
    async getOptionContracts() { return []; },
    async getOptionChain() { return []; },
    async getFullQuotes() { return {}; },
    async getIntradayCandles() { return { candles: [] }; }
  };
  const result = await buildUpstoxNiftySnapshot({ client, side: "CE", nowMs });
  assert.equal(result.accepted, false);
  assert.equal(result.strategyEligible, false);
  assert.equal(result.orderRouting, "DISABLED");
});

test("builds the six-contract Upstox paper snapshot required by the dashboard engine", async () => {
  const nowMs = Date.parse("2026-12-27T10:00:00+05:30");
  const expiry = "2026-12-31";
  const strikes = [25950,26000,26050];
  const contracts = [];
  const chain = [];
  const quotes = { "NSE_INDEX:Nifty 50": {
    instrument_token: "NSE_INDEX|Nifty 50",
    timestamp: new Date(nowMs - 500).toISOString(), last_price: 26010
  }};
  let id = 10000;
  for (const strike of strikes) {
    const callKey = `NSE_FO|${id++}`, putKey = `NSE_FO|${id++}`;
    contracts.push(
      { exchange:"NSE",segment:"NSE_FO",name:"NIFTY",instrument_type:"CE",instrument_key:callKey,expiry,strike_price:strike,lot_size:65,tick_size:0.05,trading_symbol:`NIFTY ${strike} CE 31 DEC 26` },
      { exchange:"NSE",segment:"NSE_FO",name:"NIFTY",instrument_type:"PE",instrument_key:putKey,expiry,strike_price:strike,lot_size:65,tick_size:0.05,trading_symbol:`NIFTY ${strike} PE 31 DEC 26` }
    );
    const quote = key => ({
      instrument_token:key,timestamp:new Date(nowMs-500).toISOString(),last_price:120,
      depth:{buy:[{price:119.9,quantity:300},{price:119.85,quantity:200}],sell:[{price:120.1,quantity:100},{price:120.15,quantity:100}]},volume:5000,oi:100000
    });
    quotes[`NSE_FO:${strike}CE`] = quote(callKey);
    quotes[`NSE_FO:${strike}PE`] = quote(putKey);
    chain.push({
      expiry,underlying_spot_price:26010,strike_price:strike,
      call_options:{instrument_key:callKey,market_data:{oi:100000,prev_oi:99000,volume:5000},option_greeks:{iv:12,delta:0.5,theta:-4}},
      put_options:{instrument_key:putKey,market_data:{oi:100000,prev_oi:99000,volume:5000},option_greeks:{iv:12,delta:-0.5,theta:-4}}
    });
  }
  const candles = Array.from({length:24},(_,i)=>{
    const close=26000+i*2, time=new Date(nowMs-(24-i)*5*60_000).toISOString();
    return [time,close-1,close+2,close-2,close,1000,0];
  });
  const client = {
    async getOptionContracts(){return contracts;},
    async getOptionChain(){return chain;},
    async getFullQuotes(){return quotes;},
    async getIntradayCandles(){return {candles};}
  };
  const result=await buildUpstoxNiftyPaperSnapshot({client,expiry,nowMs});
  assert.equal(result.accepted,true,result.reason);
  assert.equal(result.snapshot.options.length,6);
  assert.equal(result.snapshot.sourceVerified,true);
  assert.equal(result.strategyEligible,false);
  assert.equal(result.orderRouting,"DISABLED");
  assert.equal(result.microstructure.underlyingCandles.available, true);
  assert.equal(result.microstructure.optionOrderBooks.length, 6);
  assert.equal(result.microstructure.optionOrderBooks.every(book => book.available === true), true);
  assert.equal(result.microstructure.optionOrderBooks[0].pressure, "BUY_SIDE_DOMINANT");
  assert.equal(result.microstructure.optionOrderBooks[0].levelsUsed, 2);
});

test("reports a safe failing stage when Upstox quote retrieval is rejected", async () => {
  const nowMs = Date.parse("2026-12-27T10:00:00+05:30");
  const expiry = "2026-12-31";
  const contracts = [];
  const chain = [];
  for (const strike of [25950,26000,26050]) {
    const ce = `NSE_FO|${strike}1`;
    const pe = `NSE_FO|${strike}2`;
    contracts.push(
      { exchange:"NSE",segment:"NSE_FO",name:"NIFTY",instrument_type:"CE",instrument_key:ce,expiry,strike_price:strike,lot_size:65,tick_size:0.05 },
      { exchange:"NSE",segment:"NSE_FO",name:"NIFTY",instrument_type:"PE",instrument_key:pe,expiry,strike_price:strike,lot_size:65,tick_size:0.05 }
    );
    chain.push({ expiry, underlying_spot_price:26010, strike_price:strike,
      call_options:{instrument_key:ce}, put_options:{instrument_key:pe} });
  }
  const client = {
    async getOptionContracts(){ return contracts; },
    async getOptionChain(){ return chain; },
    async getFullQuotes(){ throw new Error("UPSTOX_AUTH_OR_PERMISSION_FAILED"); }
  };
  const result = await buildUpstoxNiftyPaperSnapshot({client,expiry,nowMs});
  assert.equal(result.accepted,false);
  assert.equal(result.reason,"UPSTOX_AUTH_OR_PERMISSION_FAILED");
  assert.equal(result.diagnostics.stage,"full_quotes");
  assert.equal(result.orderRouting,"DISABLED");
});

test("selects requested 10-minute intraday candles and 5-year native weekly history", async () => {
  const nowMs = Date.parse("2026-12-31T10:00:00+05:30");
  const rows = [
    ["2026-12-31T09:45:00+05:30", 26000, 26020, 25990, 26010, 1000, 0],
    ["2026-12-31T09:55:00+05:30", 26010, 26030, 26000, 26020, 1200, 0]
  ];
  const requests = [];
  const client = {
    async getIntradayCandles(args) { requests.push(args); return { candles: rows }; }
  };
  const intraday = await getUpstoxNiftyCandles({ client, nowMs, interval: 10, range: "1W" });
  assert.equal(intraday.accepted, true, intraday.reason);
  assert.equal(intraday.interval, "10m");
  assert.equal(requests[0].unit, "minutes");
  assert.equal(requests[0].interval, 10);
  assert.equal(requests[0].includeIntraday, true);
  assert.equal(requests[0].fromDate, "2026-12-25", "one-week range includes seven calendar dates");
  const dayOnly = await getUpstoxNiftyCandles({ client, nowMs, interval: 1, range: "1D" });
  assert.equal(dayOnly.accepted, true, dayOnly.reason);
  assert.equal(requests[1].fromDate, "2026-12-31", "one-day range starts on today's IST date");
  const weeklyRows = [
    ["2026-12-21T00:00:00+05:30", 25900, 26100, 25800, 26000, 100000, 0],
    ["2026-12-28T00:00:00+05:30", 26000, 26200, 25900, 26100, 120000, 0]
  ];
  const weeklyClient = {
    async getIntradayCandles(args) { requests.push(args); return { candles: weeklyRows }; }
  };
  const weekly = await getUpstoxNiftyCandles({ client: weeklyClient, nowMs, interval: 1, range: "5Y" });
  assert.equal(weekly.accepted, true, weekly.reason);
  assert.equal(weekly.interval, "1W");
  assert.equal(weekly.range, "5Y");
  assert.equal(requests[2].unit, "weeks");
  assert.equal(requests[2].includeIntraday, false);
});

test("rejects unsupported candle interval or chart range without calling provider", async () => {
  let called = false;
  const client = { async getIntradayCandles() { called = true; return { candles: [] }; } };
  const invalidInterval = await getUpstoxNiftyCandles({ client, interval: 2, range: "1W" });
  const invalidRange = await getUpstoxNiftyCandles({ client, interval: 5, range: "ALL" });
  assert.equal(invalidInterval.reason, "UPSTOX_CANDLE_REQUEST_INVALID");
  assert.equal(invalidRange.reason, "UPSTOX_CANDLE_REQUEST_INVALID");
  assert.equal(called, false);
});

test("loads the latest weekday session for a one-day chart when opened on Saturday", async () => {
  const nowMs = Date.parse("2027-01-09T10:00:00+05:30");
  let request;
  const client = {
    async getIntradayCandles(args) {
      request = args;
      return { candles: [
        ["2027-01-08T15:20:00+05:30", 26000, 26020, 25990, 26010, 1000, 0],
        ["2027-01-08T15:25:00+05:30", 26010, 26030, 26000, 26020, 1200, 0]
      ] };
    }
  };
  const result = await getUpstoxNiftyCandles({ client, nowMs, interval: 5, range: "1D" });
  assert.equal(result.accepted, true, result.reason);
  assert.equal(request.toDate, "2027-01-08");
  assert.equal(request.fromDate, "2027-01-08");
});
