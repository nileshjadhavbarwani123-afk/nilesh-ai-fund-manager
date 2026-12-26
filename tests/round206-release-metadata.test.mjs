import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Round 216 release metadata is consistent across package, server, and PWA", async () => {
  const [pkg, server, manifest, readme] = await Promise.all([
    read("../package.json"), read("../server.mjs"), read("../manifest.webmanifest"), read("../README.md")
  ]);
  assert.equal(JSON.parse(pkg).name, "nilesh-ai-fund-manager-round216");
  assert.match(server, /release: "Round 216"/);
  assert.match(server, /NILESH AI Fund Manager Round 216 read-only backend/);
  assert.match(manifest, /Round 216 NIFTY paper dashboard/);
  assert.match(readme, /## Round 216 release notes/);
  assert.doesNotMatch(server, /release: "Round 204"/);
});
