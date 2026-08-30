import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

await mkdir(resolve("artifacts/s12/visual"), { recursive: true });
const result = spawnSync(
  process.execPath,
  [
    resolve("node_modules/vitest/vitest.mjs"),
    "run",
    "tests/visual/visual-regression.test.ts",
    "--reporter=json",
    "--outputFile=artifacts/s12/visual/visual-regression.json",
  ],
  { stdio: "inherit" },
);
process.exitCode = result.status ?? 1;
/* global process */
