import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, relative } from "node:path";

export const SEMVER =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/u;

export function normalizeTag(value) {
  const tag = value?.trim();
  return tag?.startsWith("v") ? tag.slice(1) : tag;
}

export function verifyVersions({ packageVersions, releaseTag }) {
  const versions = [...new Set(packageVersions)];
  if (versions.length !== 1) {
    return { status: "FAIL", details: `Version mismatch: ${versions.join(", ")}` };
  }
  if (!SEMVER.test(versions[0])) {
    return { status: "FAIL", details: `Invalid SemVer: ${versions[0]}` };
  }
  if (releaseTag && normalizeTag(releaseTag) !== versions[0]) {
    return { status: "FAIL", details: `Tag ${releaseTag} does not match ${versions[0]}` };
  }
  return { status: "PASS", version: versions[0], tag: releaseTag ?? null };
}

export async function sha256(path) {
  const hash = createHash("sha256");
  hash.update(await readFile(path));
  return hash.digest("hex");
}

export function artifactRecord(root, path, digest) {
  return { name: basename(path), path: relative(root, path).replaceAll("\\", "/"), sha256: digest };
}
