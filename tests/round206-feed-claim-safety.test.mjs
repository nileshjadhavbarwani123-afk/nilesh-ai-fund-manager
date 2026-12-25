import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = () => readFile(new URL("../index.html", import.meta.url), "utf8");

test("paper tracker never labels user-entered provider details as authenticated market data", async () => {
  const source = await html();
  assert.match(source, /Manual snapshot \(NOT verified\)/);
  assert.match(source, /User-claimed provider \(NOT authenticated\)/);
  assert.match(source, /if\(source==='claimed'\)/);
  assert.match(source, /USER CLAIM · NOT VERIFIED/);
  assert.doesNotMatch(source, /value="verified">Claimed verified feed/);
});

test("30-day paper tracker cannot produce a pass from manually claimed provider records", async () => {
  const source = await html();
  assert.match(source, /const claimedProvider=state\.trades\.filter\(t=>t\.source==='claimed'\|\|t\.source==='verified'\)/);
  assert.match(source, /NOT VALIDATED · REVIEW REQUIRED/);
  assert.match(source, /Server-signed feed evidence/);
  assert.doesNotMatch(source, /PRELIMINARY REVIEW ONLY: 30 दिन/);
});
