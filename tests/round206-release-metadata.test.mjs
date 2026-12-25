import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Round 206 release metadata is consistent across package, server, and PWA", async () => {
  const [pkg, server, manifest, readme] = await Promise.all([
    read("../package.json"), read("../server.mjs"), read("../manifest.webmanifest"), read("../README.md")
  ]);
  assert.equal(JSON.parse(pkg).name, "nilesh-ai-fund-manager-round206");
  assert.match(server, /release: "Round 206"/);
  assert.match(server, /NILESH AI Fund Manager Round 206 read-only backend/);
  assert.match(manifest, /Round 206 NIFTY paper dashboard/);
  assert.match(readme, /## Round 206 release notes/);
  assert.doesNotMatch(server, /release: "Round 204"/);
});
