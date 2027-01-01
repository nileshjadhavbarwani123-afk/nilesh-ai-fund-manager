import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Auto Paper restores only a previously explicit user opt-in", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /try\{autoEnabled=safeStorage\.getItem\(AUTO_KEY\)==='true';\}catch\(_\)\{autoEnabled=false;\}/);
  assert.doesNotMatch(html, /try\{safeStorage\.setItem\(AUTO_KEY,'false'\);\}catch\(_\)\{\}/);
});

test("Auto Paper remains approval-gated and never enables broker orders", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /pendingAutoApproval=\{snapshot:s,side:base\.signal,proposal,createdAt:Date\.now\(\)\}/);
  assert.match(html, /qtApprove.*approvePendingAutoPaper/s);
  assert.match(html, /LIVE ORDERS DISABLED/);
});
