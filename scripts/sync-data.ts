import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { normalizeContent, type ContentSnapshot } from "../packages/data/src/index.ts";
import {
  isDirectScript,
  jsonReport,
  outputPath,
  parseArgs,
  readJson,
  repositoryRoot,
  sha256,
  stableJson,
} from "./shared.ts";

export interface ContentSyncOptions {
  root?: string;
  input?: string;
  output?: string;
  report?: string;
}

export interface ContentSyncReport {
  status: "PASS" | "FAIL";
  sourceVersion?: string;
  extractedAt?: string;
  payloadSha256?: string;
  snapshotPath: string;
  issues: string[];
  networkRequests: number;
}

export function syncData(options: ContentSyncOptions = {}): ContentSnapshot {
  const root = resolve(options.root ?? repositoryRoot);
  const inputPath = outputPath(root, options.input, "content/source/fixture-content.json");
  const outputPathValue = outputPath(
    root,
    options.output,
    "content/snapshots/normalized-content.json",
  );
  const reportPath = outputPath(root, options.report, "content-validation-report.json");
  const source = readJson(inputPath);
  const payloadSha256 = sha256(stableJson(source));
  const report: ContentSyncReport = {
    status: "FAIL",
    snapshotPath: relative(root, outputPathValue).replaceAll("\\", "/"),
    issues: [],
    networkRequests: 0,
  };
  try {
    const snapshot = normalizeContent(source, payloadSha256);
    report.status = "PASS";
    report.sourceVersion = snapshot.contentVersion.sourceVersion;
    report.extractedAt = snapshot.contentVersion.extractedAt;
    report.payloadSha256 = payloadSha256;
    mkdirSync(dirname(outputPathValue), { recursive: true });
    writeFileSync(outputPathValue, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
    jsonReport(reportPath, report);
    return snapshot;
  } catch (error) {
    report.issues = error instanceof Error ? [error.message] : [String(error)];
    jsonReport(reportPath, report);
    throw error;
  }
}

export function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const options: ContentSyncOptions = {};
  const input = args.get("input");
  const output = args.get("output");
  const report = args.get("report");
  if (input) options.input = input;
  if (output) options.output = output;
  if (report) options.report = report;
  syncData(options);
}

if (isDirectScript(import.meta.url)) main();
