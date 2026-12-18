import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const scriptPattern = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
let count = 0;
let match;

while ((match = scriptPattern.exec(html)) !== null) {
  const source = match[1].trim();
  if (!source) continue;
  count += 1;
  new vm.Script(source, { filename: `index.html:inline-script-${count}.js` });
}

if (count === 0) {
  throw new Error("No inline scripts were found in index.html");
}

const required = [
  'name="nilesh-release" content="Round 191"',
  'data-release="Round 191"',
  "function refreshSimpleDecisionPanel()",
  "refreshSimpleDecisionPanel()",
  "const decision=feedHealthy&&/^(BUY CE|BUY PE|EXIT)$/.test(rawDecision)?rawDecision:'WAIT';"
];

for (const fragment of required) {
  if (!html.includes(fragment)) {
    throw new Error(`Required Round 191 safety/UI fragment missing: ${fragment}`);
  }
}

for (const stale of ["ROUND 189 · MOBILE PAPER BUILD", "COMBINED SECURE BUILD · ROUND 168"]) {
  if (html.includes(stale)) {
    throw new Error(`Stale release label remains: ${stale}`);
  }
}

console.log(`PASS: ${count} inline scripts compile; Round 191 metadata and WAIT fail-safe checks pass.`);
