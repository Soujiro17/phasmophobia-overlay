/* global process, console */

import { execFileSync, spawnSync } from "node:child_process";
import { readdir, readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { sha256, verifyVersions } from "./release-contract.mjs";

const root = resolve(process.cwd());
const artifacts = resolve(root, "artifacts/s13");
const buildArtifacts = resolve(artifacts, "build");
const packageFiles = ["apps/desktop/package.json", "apps/desktop/src-tauri/Cargo.toml"];

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function git(args) {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "UNKNOWN";
  }
}

async function packageVersion(path) {
  if (path.endsWith(".json"))
    return JSON.parse(await readFile(resolve(root, path), "utf8")).version;
  const text = await readFile(resolve(root, path), "utf8");
  return /^version\s*=\s*"([^"]+)"/mu.exec(text)?.[1] ?? "UNKNOWN";
}

async function verifySemver() {
  const versions = await Promise.all(packageFiles.map(packageVersion));
  const result = verifyVersions({
    packageVersions: versions,
    releaseTag: process.env.RELEASE_TAG ?? process.env.GITHUB_REF_NAME,
  });
  await writeJson(resolve(artifacts, "semver.json"), {
    ...result,
    packageFiles,
    packageVersions: versions,
  });
  console.log(`${result.status}: ${result.details ?? `release version ${result.version}`}`);
  if (result.status === "FAIL") process.exitCode = 1;
}

async function collectWorkspacePackages() {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.name === "package.json") files.push(path);
    }
  }
  await walk(root);
  return files.sort();
}

async function sbom() {
  const components = [];
  for (const path of await collectWorkspacePackages()) {
    const pkg = JSON.parse(await readFile(path, "utf8"));
    if (!pkg.name || !pkg.version) continue;
    components.push({
      type: "library",
      name: pkg.name,
      version: pkg.version,
      purl: `pkg:npm/${pkg.name}@${pkg.version}`,
    });
    for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
      if (String(version).startsWith("workspace:")) continue;
      components.push({
        type: "library",
        name,
        version: String(version),
        purl: `pkg:npm/${name}@${version}`,
      });
    }
  }
  const lockfile = resolve(root, "pnpm-lock.yaml");
  const lockHash = await sha256(lockfile);
  const cargoLock = resolve(root, "apps/desktop/src-tauri/Cargo.lock");
  const cargoLockHash = await sha256(cargoLock);
  const report = {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:${lockHash.slice(0, 8)}-${lockHash.slice(8, 12)}-4${lockHash.slice(13, 16)}-8${lockHash.slice(17, 20)}-${lockHash.slice(20, 32)}`,
    version: 1,
    metadata: {
      component: {
        type: "application",
        name: "Phasmo Overlay",
        version: await packageVersion("apps/desktop/package.json"),
      },
    },
    components: components.sort((a, b) =>
      `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`),
    ),
    properties: [
      { name: "phasmophobia.lockfile.sha256", value: lockHash },
      { name: "phasmophobia.cargo.lock.sha256", value: cargoLockHash },
      { name: "phasmophobia.advisories", value: "NOT_RUN_NETWORK_DISABLED" },
      { name: "phasmophobia.license_review", value: "NOT_RUN_EXTERNAL_REQUIRED" },
    ],
  };
  await writeJson(resolve(artifacts, "dependency-sbom.cdx.json"), report);
  await writeJson(resolve(artifacts, "dependency-audit.json"), {
    status: "NOT_RUN_NETWORK_DISABLED",
    lockfile: "pnpm-lock.yaml",
    lockfileSha256: lockHash,
    cargoLock: "apps/desktop/src-tauri/Cargo.lock",
    cargoLockSha256: cargoLockHash,
    command: "pnpm audit --json",
    note: "Run registry and Cargo advisory scans in a release environment; this report makes no vulnerability or license claim.",
  });
  console.log(
    `PASS: deterministic static SBOM (${components.length} components); advisory scan remains NOT_RUN_NETWORK_DISABLED`,
  );
}

async function releaseNotes() {
  const discovered = git(["describe", "--tags", "--abbrev=0", "HEAD^"]);
  const previous = process.env.PREVIOUS_TAG ?? (discovered === "UNKNOWN" ? undefined : discovered);
  const range = previous ? `${previous}..HEAD` : "-20";
  const log = git(["log", "--no-decorate", "--pretty=format:- %s (%h)", range]);
  const version = await packageVersion("apps/desktop/package.json");
  const notes = `# Phasmo Overlay ${version}\n\nGenerated from ${previous ? `${previous}..HEAD` : "the latest 20 commits"}.\n\n${log || "- No commits found"}\n\n## Verification\n\n- Signing and public distribution: NOT_RUN_EXTERNAL_REQUIRED\n`;
  await mkdir(buildArtifacts, { recursive: true });
  await writeFile(resolve(buildArtifacts, "release-notes.md"), notes, "utf8");
  console.log("PASS: deterministic release notes generated");
}

async function provenance() {
  const lockHash = await sha256(resolve(root, "pnpm-lock.yaml"));
  const version = await packageVersion("apps/desktop/package.json");
  const subjects = [];
  for (const path of await filesUnder(buildArtifacts)) {
    if (path.endsWith("provenance.json")) continue;
    subjects.push({
      name: relative(root, path).replaceAll("\\", "/"),
      digest: { sha256: await sha256(path) },
    });
  }
  const report = {
    schema: "https://in-toto.io/Statement/v1",
    type: "https://slsa.dev/provenance/v1",
    subject: subjects,
    predicate: {
      buildType: "https://github.com/phasmophobia-overlay/s13-release-build",
      builder: { id: process.env.GITHUB_WORKFLOW_REF ?? "local" },
      invocation: {
        configSource: {
          uri: process.env.GITHUB_SERVER_URL
            ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}`
            : "local",
        },
        parameters: { version },
      },
      metadata: {
        sourceCommit: process.env.GITHUB_SHA ?? git(["rev-parse", "HEAD"]),
        reproducibleInputs: { node: process.version, pnpmLockSha256: lockHash },
      },
    },
  };
  await writeJson(resolve(buildArtifacts, "provenance.json"), report);
  console.log("PASS: provenance metadata generated without signing claim");
}

async function updateManifest() {
  const version = await packageVersion("apps/desktop/package.json");
  const files = [];
  for (const path of await filesUnder(buildArtifacts)) {
    if (path.endsWith("update-manifest.json") || path.endsWith("SHA256SUMS.txt")) continue;
    files.push({
      path: relative(buildArtifacts, path).replaceAll("\\", "/"),
      sha256: await sha256(path),
    });
  }
  await writeJson(resolve(buildArtifacts, "update-manifest.json"), {
    schema: "phasmo-overlay/update-manifest/v1",
    version,
    tag: process.env.RELEASE_TAG ?? process.env.GITHUB_REF_NAME ?? null,
    artifacts: files.sort((a, b) => a.path.localeCompare(b.path)),
    signing: "NOT_RUN_EXTERNAL_REQUIRED",
  });
  console.log(`PASS: update manifest generated for ${files.length} artifacts`);
}

async function filesUnder(directory) {
  const result = [];
  async function walk(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) await walk(child);
      else result.push(child);
    }
  }
  try {
    await stat(directory);
  } catch {
    return result;
  }
  await walk(directory);
  return result.sort();
}

async function checksums() {
  const files = (await filesUnder(buildArtifacts)).filter(
    (path) => !path.endsWith("SHA256SUMS.txt"),
  );
  const entries = [];
  for (const path of files)
    entries.push(`${await sha256(path)}  ${relative(buildArtifacts, path).replaceAll("\\", "/")}`);
  await writeFile(
    resolve(buildArtifacts, "SHA256SUMS.txt"),
    `${entries.join("\n")}${entries.length ? "\n" : ""}`,
    "utf8",
  );
  console.log(`PASS: SHA-256 manifest generated for ${entries.length} artifacts`);
}

async function signatureVerify() {
  const command = process.env.S13_SIGNATURE_COMMAND;
  const result = command
    ? spawnSync(command, { cwd: root, shell: true, stdio: "inherit" })
    : { status: 0 };
  const report = command
    ? { status: result.status === 0 ? "PASS" : "FAIL", command: "configured external verifier" }
    : {
        status: "NOT_RUN_EXTERNAL_REQUIRED",
        command: "S13_SIGNATURE_COMMAND",
        note: "Configure a verifier over the release artifact and trusted public key; never generate keys in CI.",
      };
  await writeJson(resolve(buildArtifacts, "signature-verification.json"), report);
  console.log(`${report.status}: signature verification`);
  if (report.status === "FAIL") process.exitCode = 1;
}

const command = process.argv[2] ?? "all";
if (command === "semver") await verifySemver();
else if (command === "sbom") await sbom();
else if (command === "notes") await releaseNotes();
else if (command === "provenance") await provenance();
else if (command === "checksums") await checksums();
else if (command === "manifest") await updateManifest();
else if (command === "signature") await signatureVerify();
else if (command === "all") {
  await verifySemver();
  if (!process.exitCode) {
    await sbom();
    await releaseNotes();
    await provenance();
    await checksums();
    await updateManifest();
    await signatureVerify();
  }
} else {
  console.error(`Unknown release command: ${command}`);
  process.exitCode = 2;
}
