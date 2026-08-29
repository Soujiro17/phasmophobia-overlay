import { resolve } from "node:path";
import { validateContentSnapshot } from "../packages/data/src/index.ts";
import { isDirectScript, outputPath, parseArgs, readJson, repositoryRoot } from "./shared.ts";

export function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const root = resolve(args.get("root") ?? repositoryRoot);
  const snapshotPath = outputPath(
    root,
    args.get("input"),
    "content/snapshots/normalized-content.json",
  );
  validateContentSnapshot(readJson(snapshotPath));
  process.stdout.write(`Validated local content snapshot: ${snapshotPath}\n`);
}

if (isDirectScript(import.meta.url)) main();
