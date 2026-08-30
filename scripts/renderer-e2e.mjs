import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

await mkdir(resolve("artifacts/s12/e2e"), { recursive: true });
const result = spawnSync(
  process.execPath,
  [
    resolve("node_modules/vitest/vitest.mjs"),
    "run",
    "tests/e2e/renderer.e2e.test.tsx",
    "tests/e2e/harness-contract.test.ts",
    "--reporter=json",
    "--outputFile=artifacts/s12/e2e/renderer-e2e.json",
  ],
  { stdio: "inherit", env: { ...process.env, VITE_TEST_HARNESS: "1" } },
);
process.exitCode = result.status ?? 1;
/* global process */
