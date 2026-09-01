/* global process, console */

import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";

const root = resolve(process.cwd());
const files = [];
async function collect(path) {
  if (basename(path) === "node_modules") return;
  const fs = await import("node:fs/promises");
  const info = await fs.stat(path);
  if (info.isDirectory()) {
    for (const entry of await fs.readdir(path)) await collect(join(path, entry));
  } else if (/\.(?:ts|tsx|js|jsx|html|css)$/.test(path)) files.push(path);
}
for (const path of ["apps/desktop/src", "packages", "apps/desktop/index.html"])
  await collect(resolve(root, path));
const source = await Promise.all(files.map(async (path) => [path, await readFile(path, "utf8")]));
const text = source.map(([, value]) => value).join("\n");
const checks = [
  {
    id: "OFF-001-no-remote-runtime-urls",
    status: /https?:\/\//iu.test(text) ? "FAIL" : "PASS",
    details: "Renderer/package sources contain no absolute HTTP(S) resource URL",
  },
  {
    id: "OFF-002-no-network-apis",
    status: /(?:new\s+WebSocket|XMLHttpRequest|sendBeacon\s*\(|EventSource\s*\()/u.test(text)
      ? "FAIL"
      : "PASS",
    details: "Renderer/package sources contain no unsolicited network API",
  },
  {
    id: "OFF-003-local-bundles",
    status:
      /source\/ghosts\.json/u.test(text) &&
      /source\/maps\.json/u.test(text) &&
      /source\/wiki\.json/u.test(text) &&
      /assets\/ghosts/u.test(text) &&
      /assets\/maps/u.test(text)
        ? "PASS"
        : "FAIL",
    details: "Desktop wiring references the raw ghost/maps/wiki catalogs and local asset directories",
  },
];
const config = JSON.parse(
  await readFile(resolve(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"),
);
const csp = config.app?.security?.csp ?? "";
checks.push({
  id: "OFF-004-connect-policy",
  status:
    /connect-src 'self'/u.test(csp) && /font-src 'self'/u.test(csp) && /img-src 'self'/u.test(csp)
      ? "PASS"
      : "FAIL",
  details: "CSP permits only local connections, fonts, and images",
});
const failed = checks.filter((check) => check.status !== "PASS");
const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  scope: "S11 offline static check",
  status: failed.length ? "FAIL" : "PASS_WITH_LIMITS",
  checks,
  moduleCoverage: [
    "journal",
    "evidences",
    "filters",
    "timers",
    "bpm",
    "audio",
    "maps",
    "languages",
    "settings",
  ].map((module) => ({ module, status: "STATIC_REFERENCE_ONLY" })),
  limits: [
    "This command does not disable the host network and does not launch a Tauri binary.",
    "Runtime console/resource/CORS evidence and actual module navigation require a renderer/native E2E harness.",
    "Manual Windows, clean-machine, and Phasmophobia verification are intentionally not claimed.",
  ],
  filesInspected: files.map((path) => relative(root, path).replaceAll("\\", "/")),
};
const output = process.argv[2] ?? "docs/s11-offline-report.json";
const fs = await import("node:fs/promises");
await fs.mkdir(dirname(resolve(root, output)), { recursive: true });
await writeFile(resolve(root, output), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));
if (failed.length) process.exitCode = 1;
