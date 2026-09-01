import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ghostsJsonSchema, mapsJsonSchema, wikiJsonSchema } from "../packages/data/src/index.ts";
import { isDirectScript, outputPath, parseArgs, repositoryRoot } from "./shared.ts";

export function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const root = resolve(args.get("root") ?? repositoryRoot);
  const ghostsPath = outputPath(root, args.get("input"), "content/source/ghosts.json");
  const mapsPath = resolve(root, "content/source/maps.json");
  const wikiPath = resolve(root, "content/source/wiki.json");
  const ghosts = ghostsJsonSchema.parse(JSON.parse(readFileSync(ghostsPath, "utf8")) as unknown);
  const maps = mapsJsonSchema.parse(JSON.parse(readFileSync(mapsPath, "utf8")) as unknown);
  const wiki = wikiJsonSchema.parse(JSON.parse(readFileSync(wikiPath, "utf8")) as unknown);
  if (/https?:\/\//u.test(JSON.stringify(ghosts))) throw new Error("ghosts.json contains a remote URL");
  if (/https?:\/\//u.test(JSON.stringify(maps))) throw new Error("maps.json contains a remote URL");
  process.stdout.write(
    `Validated local ghosts.json, maps.json and wiki.json (${ghosts.ghosts.length} ghosts, ${Object.keys(ghosts.evidence).length} evidences, ${maps.length} maps, ${Object.keys(wiki).length} wiki entries)\n`,
  );
}

if (isDirectScript(import.meta.url)) main();
