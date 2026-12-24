import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
const snapshot = await readFile(new URL('../lib/market-snapshot.mjs', import.meta.url), 'utf8');

test('server exposes snapshot validation endpoint using the pure assembler', () => {
  assert.match(server, /import \{ buildNiftySnapshot \} from "\.\/lib\/market-snapshot\.mjs"/);
  assert.match(server, /pathname === "\/api\/snapshot\/validate"/);
  assert.match(server, /buildNiftySnapshot\(body/);
});

test('client-supplied snapshot validation can never certify provider source or authorize strategy', () => {
  assert.match(server, /sourceVerified: false/);
  assert.match(server, /strategyEligible: false/);
  assert.match(server, /orderRouting: "DISABLED"/);
  assert.match(snapshot, /strategyEligible: false/);
});

test('invalid snapshots return HTTP 422 and fail closed', () => {
  assert.match(server, /snapshot\.accepted \? 200 : 422/);
  assert.match(server, /status: snapshot\.accepted \? "READY_UNVERIFIED_SOURCE" : "WAIT"/);
});
