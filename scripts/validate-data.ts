import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ghostsJsonSchema } from "../packages/data/src/index.ts";
import { isDirectScript, outputPath, parseArgs, repositoryRoot } from "./shared.ts";

export function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const root = resolve(args.get("root") ?? repositoryRoot);
  const sourcePath = outputPath(root, args.get("input"), "content/source/ghosts.json");
  const source = JSON.parse(readFileSync(sourcePath, "utf8")) as unknown;
  const parsed = ghostsJsonSchema.parse(source);
  const text = JSON.stringify(parsed);
  if (/https?:\/\//u.test(text)) throw new Error("ghosts.json contains a remote URL");
  process.stdout.write(
    `Validated local ghosts.json: ${sourcePath} (${parsed.ghosts.length} ghosts, ${Object.keys(parsed.evidence).length} evidences)\n`,
  );
}

if (isDirectScript(import.meta.url)) main();
