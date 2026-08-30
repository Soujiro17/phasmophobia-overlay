/* global process */

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const result = spawnSync(
  process.execPath,
  [
    resolve("node_modules/vitest/vitest.mjs"),
    "run",
    "tests/performance/performance-budget.test.ts",
  ],
  {
    stdio: "inherit",
  },
);
process.exitCode = result.status ?? 1;
