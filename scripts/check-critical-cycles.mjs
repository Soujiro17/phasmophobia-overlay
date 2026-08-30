/* global console */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";

const workspaceRoot = process.cwd();
const packageNames = [
  "domain",
  "data",
  "candidate-engine",
  "timers",
  "bpm",
  "maps",
  "i18n",
  "settings",
  "ui",
];
const graph = new Map();

for (const packageName of packageNames) {
  const packagePath = resolve(workspaceRoot, "packages", packageName, "package.json");
  const manifest = JSON.parse(await readFile(packagePath, "utf8"));
  const allDependencies = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.peerDependencies,
  };
  graph.set(
    manifest.name,
    Object.keys(allDependencies ?? {}).filter((dependency) => dependency.startsWith("@phasmo/")),
  );
}

const visiting = new Set();
const visited = new Set();
const path = [];

function visit(node) {
  if (visiting.has(node)) {
    const cycleStart = path.indexOf(node);
    throw new Error(
      `Critical package cycle detected: ${[...path.slice(cycleStart), node].join(" -> ")}`,
    );
  }
  if (visited.has(node)) return;

  visiting.add(node);
  path.push(node);
  for (const dependency of graph.get(node) ?? []) visit(dependency);
  path.pop();
  visiting.delete(node);
  visited.add(node);
}

for (const packageName of graph.keys()) visit(packageName);

console.log(`Critical package cycle check passed (${graph.size} packages).`);
