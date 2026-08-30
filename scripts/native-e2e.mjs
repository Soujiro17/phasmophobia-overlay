/* global process */

import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

await mkdir(resolve("artifacts/s12/e2e"), { recursive: true });
const contract = spawnSync(
  process.execPath,
  [resolve("node_modules/vitest/vitest.mjs"), "run", "tests/e2e/native-tauri-e2e.test.ts"],
  { stdio: "inherit" },
);
const report = {
  schemaVersion: 1,
  scope: "S12 native Tauri E2E",
  status: contract.status === 0 ? "CONTRACT_PASS_NATIVE_NOT_RUN" : "FAIL",
  contractExitCode: contract.status ?? 1,
  nativeCommand: process.env.S12_TAURI_E2E_COMMAND ? "configured" : "NOT_CONFIGURED",
  releaseWindowSmoke:
    process.env.S12_NATIVE_RELEASE_EXECUTABLE ? "configured" : "NOT_CONFIGURED",
  manualGate:
    "Windows/Tauri runtime, focus, display, sleep/resume, and game integration require tests/manual/phasmophobia-certification.md",
};
let exitCode = contract.status ?? 1;
if (contract.status === 0 && process.env.S12_TAURI_E2E_COMMAND) {
  const native = spawnSync(process.env.S12_TAURI_E2E_COMMAND, {
    shell: true,
    stdio: "inherit",
    env: { ...process.env, VITE_TEST_HARNESS: "1" },
  });
  report.status = native.status === 0 ? "PASS" : "FAIL";
  report.nativeExitCode = native.status ?? 1;
  exitCode = native.status ?? 1;
}
if (contract.status === 0 && process.env.S12_NATIVE_RELEASE_EXECUTABLE) {
  if (process.platform !== "win32") {
    report.releaseWindowSmoke = "WINDOWS_REQUIRED";
    exitCode = 1;
  } else {
    const smoke = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        resolve("scripts/windows-native-smoke.ps1"),
        "-Executable",
        process.env.S12_NATIVE_RELEASE_EXECUTABLE,
      ],
      { stdio: "inherit" },
    );
    report.releaseWindowSmoke = smoke.status === 0 ? "PASS" : "FAIL";
    report.releaseWindowSmokeExitCode = smoke.status ?? 1;
    exitCode = smoke.status ?? 1;
  }
}
await writeFile(
  resolve("artifacts/s12/e2e/native-e2e-report.json"),
  `${JSON.stringify(report, null, 2)}\n`,
);
process.exitCode = exitCode;
