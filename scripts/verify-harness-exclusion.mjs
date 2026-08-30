import { readFile, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const dist = resolve("apps/desktop/dist");
const forbidden = [
  "__PHASMO_TEST_HARNESS__",
  "VITE_TEST_HARNESS",
  "test_harness_state",
  "test_harness_scenario",
  "test-harness/renderer",
];
const files = [];
async function collect(path) {
  for (const entry of await readdir(path)) {
    const child = join(path, entry);
    if ((await stat(child)).isDirectory()) await collect(child);
    else files.push(child);
  }
}
await collect(dist);
const violations = [];
for (const file of files) {
  const source = await readFile(file, "utf8");
  for (const marker of forbidden) if (source.includes(marker)) violations.push({ file, marker });
}
const report = {
  schemaVersion: 1,
  scope: "S12 production harness exclusion",
  status: violations.length === 0 ? "PASS" : "FAIL",
  filesScanned: files.length,
  forbiddenMarkers: forbidden,
  violations,
  rule: "Release build is built without DEV harness code; test-harness feature is debug-only.",
};
console.log(JSON.stringify(report, null, 2));
if (violations.length) process.exitCode = 1;
/* global console, process */
