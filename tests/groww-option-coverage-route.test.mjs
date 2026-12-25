import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("Groww option coverage endpoint is protected by live-data prerequisites and remains read-only", async () => {
  const server = await read("server.mjs");
  assert.match(server, /pathname === "\/api\/groww\/nifty-option-coverage"/);
  assert.match(server, /await requireLiveData\(\)/);
  assert.match(server, /buildGrowwNiftyOptionCoverage\(/);
  assert.match(server, /strategyEligible: false/);
  assert.match(server, /orderRouting: "DISABLED"/);
});

test("dashboard exposes an explicit 3 CE plus 3 PE coverage check", async () => {
  const html = await read("index.html");
  assert.match(html, /id="growwCoverageBtn"/);
  assert.match(html, /Check 3 CE \+ 3 PE Coverage/);
  assert.match(html, /\/api\/groww\/nifty-option-coverage/);
  assert.match(html, /Strategy remains disabled; no paper entry or broker order/);
});
