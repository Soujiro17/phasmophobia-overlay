import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sha256(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

export function safeLocalPath(root: string, value: string): string {
  const candidate = resolve(root, value);
  const rel = relative(resolve(root), candidate);
  if (isAbsolute(rel) || rel === ".." || rel.startsWith("..")) {
    throw new Error(`Asset path escapes repository root: ${value}`);
  }
  return candidate;
}

export function jsonReport(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function outputPath(root: string, value: string | undefined, fallback: string): string {
  return resolve(root, value ?? fallback);
}

export function parseArgs(argv: readonly string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value?.startsWith("--")) continue;
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      args.set(value.slice(2), next);
      index += 1;
    } else {
      args.set(value.slice(2), "true");
    }
  }
  return args;
}

export function isDirectScript(scriptUrl: string): boolean {
  return resolve(process.argv[1] ?? "") === resolve(fileURLToPath(scriptUrl));
}
