import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ghostsJsonSchema } from "../packages/data/src/index.ts";
import { isDirectScript, jsonReport, outputPath, parseArgs, repositoryRoot } from "./shared.ts";

export interface ContentSyncReport {
  status: "PASS" | "FAIL";
  sourcePath: string;
  ghostCount?: number;
  evidenceCount?: number;
  remoteAssetUrls: number;
  issues: string[];
}

export function validateGhostSource(root = repositoryRoot): ContentSyncReport {
  const sourcePath = outputPath(root, undefined, "content/source/ghosts.json");
  const reportPath = outputPath(root, undefined, "content-validation-report.json");
  const report: ContentSyncReport = {
    status: "FAIL",
    sourcePath: "content/source/ghosts.json",
    remoteAssetUrls: 0,
    issues: [],
  };
  try {
    const text = readFileSync(sourcePath, "utf8");
    const parsed = ghostsJsonSchema.parse(JSON.parse(text));
    report.ghostCount = parsed.ghosts.length;
    report.evidenceCount = Object.keys(parsed.evidence).length;
    report.remoteAssetUrls = (text.match(/https?:\/\//g) ?? []).length;
    if (report.remoteAssetUrls > 0) report.issues.push("ghosts.json contains remote asset URLs");
    report.status = report.issues.length === 0 ? "PASS" : "FAIL";
  } catch (error) {
    report.issues = [error instanceof Error ? error.message : String(error)];
  }
  jsonReport(reportPath, report);
  return report;
}

export function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const root = resolve(args.get("root") ?? repositoryRoot);
  const report = validateGhostSource(root);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.status === "FAIL") process.exitCode = 1;
}

if (isDirectScript(import.meta.url)) main();
