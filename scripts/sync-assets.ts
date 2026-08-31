import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";
import { validateAssetManifest, type AssetManifest } from "../packages/data/src/index.ts";
import {
  isDirectScript,
  jsonReport,
  outputPath,
  parseArgs,
  readJson,
  repositoryRoot,
  safeLocalPath,
  sha256,
  stableJson,
} from "./shared.ts";

export interface AssetSyncOptions {
  root?: string;
  manifest?: string;
  report?: string;
}

export interface AssetResult {
  id: string;
  localPath: string;
  required: boolean;
  status: "PASS" | "MISSING" | "FAIL" | "SKIP";
  observedSha256?: string;
  observedMime?: string;
  sizeBytes?: number;
  issues: string[];
}

export interface AssetSyncReport {
  status: "PASS" | "FAIL";
  sourceVersion?: string;
  extractedAt?: string;
  manifestSha256?: string;
  networkRequests: number;
  permissionGates: string[];
  issues: string[];
  assets: AssetResult[];
}

function detectMime(data: Uint8Array, path: string): string | undefined {
  if (
    data.length >= 8 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    data.length >= 12 &&
    new TextDecoder().decode(data.slice(0, 4)) === "RIFF" &&
    new TextDecoder().decode(data.slice(8, 12)) === "WAVE"
  ) {
    return "audio/wav";
  }
  const text = new TextDecoder()
    .decode(data.slice(0, 512))
    .replace(/^\uFEFF/, "")
    .trimStart();
  if (text.startsWith("<svg") || (text.startsWith("<?xml") && text.includes("<svg")))
    return "image/svg+xml";
  if (text.startsWith("{")) return "application/json";
  const extension = extname(path).toLowerCase();
  if (extension === ".ogg") return "audio/ogg";
  if (extension === ".mp3") {
    // MP3 has no single mandatory magic header; the local extension is the
    // reliable discriminator after the manifest has validated its path.
    return "audio/mpeg";
  }
  if (extension === ".webp") return "image/webp";
  return undefined;
}

function manifestSha256(manifest: AssetManifest): string {
  const copy = {
    ...manifest,
    assets: [...manifest.assets].sort((a, b) => a.id.localeCompare(b.id)),
  };
  return sha256(stableJson(copy));
}

export function syncAssets(options: AssetSyncOptions = {}): AssetSyncReport {
  const root = resolve(options.root ?? repositoryRoot);
  const manifestPath = outputPath(root, options.manifest, "assets-manifest.json");
  const reportPath = outputPath(root, options.report, "assets-report.json");
  const report: AssetSyncReport = {
    status: "FAIL",
    networkRequests: 0,
    permissionGates: [],
    issues: [],
    assets: [],
  };
  let manifest: AssetManifest;
  try {
    manifest = validateAssetManifest(readJson(manifestPath));
  } catch (error) {
    report.issues = [error instanceof Error ? error.message : String(error)];
    jsonReport(reportPath, report);
    throw error;
  }
  report.sourceVersion = manifest.sourceVersion;
  report.extractedAt = manifest.extractedAt;
  report.manifestSha256 = manifestSha256(manifest);
  for (const asset of manifest.assets) {
    const result: AssetResult = {
      id: asset.id,
      localPath: asset.localPath,
      required: asset.required,
      status: "SKIP",
      issues: [],
    };
    if (
      asset.permission.status === "external-permission-required" ||
      !asset.permission.redistributable
    ) {
      report.permissionGates.push(asset.permission.recordPath);
    }
    let path: string;
    try {
      path = safeLocalPath(root, asset.localPath);
    } catch (error) {
      result.status = "FAIL";
      result.issues.push(error instanceof Error ? error.message : String(error));
      report.assets.push(result);
      continue;
    }
    if (!existsSync(path)) {
      result.status = asset.required ? "MISSING" : "SKIP";
      if (asset.required) result.issues.push("Required asset is missing");
      report.assets.push(result);
      continue;
    }
    const data = readFileSync(path);
    result.sizeBytes = statSync(path).size;
    result.observedSha256 = sha256(data);
    const observedMime = detectMime(data, path);
    if (observedMime !== undefined) result.observedMime = observedMime;
    if (result.observedSha256 !== asset.sha256) result.issues.push("SHA-256 checksum mismatch");
    if (result.observedMime !== asset.mime)
      result.issues.push(
        `MIME mismatch: expected ${asset.mime}, got ${result.observedMime ?? "unknown"}`,
      );
    result.status = result.issues.length === 0 ? "PASS" : "FAIL";
    report.assets.push(result);
  }
  report.issues = report.assets.flatMap((asset) =>
    asset.issues.map((issue) => `${asset.id}: ${issue}`),
  );
  report.status = report.issues.length === 0 ? "PASS" : "FAIL";
  jsonReport(reportPath, report);
  if (report.status === "FAIL")
    throw new Error(`Asset validation failed: ${report.issues.join("; ")}`);
  return report;
}

export function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const options: AssetSyncOptions = {};
  const manifest = args.get("manifest");
  const report = args.get("report");
  if (manifest) options.manifest = manifest;
  if (report) options.report = report;
  syncAssets(options);
}

if (isDirectScript(import.meta.url)) main();

export { detectMime };
