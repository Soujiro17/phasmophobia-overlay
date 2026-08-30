/* global process, console */

import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";

const root = resolve(process.cwd());
const productionRoots = ["apps/desktop/src", "packages", "apps/desktop/index.html"];
const sourceFiles = [];

async function collect(path) {
  if (basename(path) === "node_modules") return;
  const stat = await import("node:fs/promises").then(({ stat }) => stat(path));
  if (stat.isDirectory()) {
    for (const entry of await import("node:fs/promises").then(({ readdir }) => readdir(path))) {
      await collect(join(path, entry));
    }
  } else if (/\.(?:ts|tsx|js|jsx|html|css|json)$/.test(path)) {
    sourceFiles.push(path);
  }
}

for (const path of productionRoots) await collect(resolve(root, path));
const contents = await Promise.all(
  sourceFiles.map(async (path) => [path, await readFile(path, "utf8")]),
);
const text = contents.map(([, value]) => value).join("\n");
const violations = [];
const check = (id, passed, details) => {
  if (!passed) violations.push({ id, details });
  return { id, status: passed ? "PASS" : "FAIL", details };
};

const checks = [
  check(
    "SEC-001-no-eval",
    !/(?:\beval\s*\(|new\s+Function\s*\()/u.test(text),
    "No eval or dynamic Function in production sources",
  ),
  check(
    "SEC-002-no-remote-runtime",
    !/https?:\/\/(?!localhost(?::\d+)?(?:[/'"]|$)|127\.0\.0\.1(?::\d+)?(?:[/'"]|$))/iu.test(
      contents
        .filter(([path]) => !path.endsWith(".json"))
        .map(([, value]) => value)
        .join("\n"),
    ),
    "No remote runtime URL in renderer/package sources",
  ),
  check(
    "SEC-003-no-shell-or-node-fs",
    !/(?:child_process|node:child_process|execSync|spawnSync|node:fs)/u.test(text),
    "Renderer/packages do not import shell or filesystem execution APIs",
  ),
  check(
    "SEC-004-no-html-sinks",
    !/(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\s*=/u.test(text),
    "No untrusted HTML sinks",
  ),
  check(
    "SEC-005-no-frontend-secrets",
    !/(?:api[_-]?key|secret|password|access[_-]?token)\s*[:=]\s*["'][^"']{8,}/iu.test(text),
    "No credential-like literals in frontend sources",
  ),
];

const tauriConfig = JSON.parse(
  await readFile(resolve(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"),
);
const csp = tauriConfig.app?.security?.csp ?? "";
checks.push(
  check(
    "SEC-006-csp",
    /default-src 'self'/u.test(csp) &&
      /script-src 'self'/u.test(csp) &&
      /connect-src 'self'/u.test(csp) &&
      /object-src 'none'/u.test(csp),
    "CSP confines scripts/connections to the local origin and disables objects",
  ),
);

const capabilities = JSON.parse(
  await readFile(resolve(root, "apps/desktop/src-tauri/capabilities/default.json"), "utf8"),
);
const permissions = capabilities.permissions ?? [];
checks.push(
  check(
    "SEC-007-minimal-capabilities",
    permissions.length > 0 &&
      !permissions.includes("core:default") &&
      permissions.every(
        (permission) =>
          permission.startsWith("core:window:allow-") || permission === "core:event:allow-listen",
      ) &&
      permissions.filter((permission) => permission.startsWith("core:event:"))
        .every((permission) => permission === "core:event:allow-listen"),
    "Capabilities contain only explicit window operations and panel-state event listening",
  ),
);

const packageJson = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const lockfile = await readFile(resolve(root, "pnpm-lock.yaml"), "utf8");
const cargoLock = await readFile(resolve(root, "apps/desktop/src-tauri/Cargo.lock"), "utf8");
const packageManifests = [
  packageJson,
  ...(await Promise.all(
    sourceFiles
      .filter((path) => basename(path) === "package.json")
      .map(async (path) => JSON.parse(await readFile(path, "utf8"))),
  )),
];
const hasLifecycleScript = packageManifests.some((manifest) =>
  Object.keys(manifest.scripts ?? {}).some((name) =>
    ["preinstall", "install", "postinstall"].includes(name),
  ),
);
checks.push(
  check(
    "DEP-001-lockfiles",
    packageJson.packageManager?.startsWith("pnpm@") &&
      lockfile.includes("lockfileVersion:") &&
      cargoLock.includes("[[package]]"),
    "Pinned pnpm and Cargo lockfiles are present",
  ),
  check(
    "DEP-002-lifecycle-scripts",
    !hasLifecycleScript,
    "Workspace packages have no install-time lifecycle execution",
  ),
);

const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  scope: "S11 security static audit",
  status: violations.length === 0 ? "PASS" : "FAIL",
  checks,
  liveAudits: {
    pnpmAudit: "NOT_RUN_NETWORK_DISABLED",
    cargoAudit: "NOT_RUN_NETWORK_DISABLED",
    sbom: "NOT_RUN_RELEASE_SCOPE",
    licenses: "NOT_RUN_RELEASE_SCOPE",
  },
  limits: [
    "Static source/config inspection only; it does not prove a clean-machine or Windows/Tauri runtime result.",
    "Live registry advisories, Cargo advisories, SBOM generation, and license authorization require a release environment and are not claimed here.",
  ],
  filesInspected: sourceFiles.map((path) => relative(root, path).replaceAll("\\", "/")),
};
const output = process.argv[2] ?? "docs/s11-security-audit.json";
await import("node:fs/promises").then(({ mkdir }) =>
  mkdir(dirname(resolve(root, output)), { recursive: true }),
);
await writeFile(resolve(root, output), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));
if (violations.length) process.exitCode = 1;
