import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { isDirectScript, repositoryRoot } from "./shared.ts";

const URL_PATTERN = /https?:\/\/[^\s"'<>\\)]+/g;
const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".mp3": "audio/mpeg",
};

type AssetReference = {
  readonly remoteUrl: string;
  readonly ghostId: string;
  readonly path: string;
};

type AssetEntry = {
  readonly remoteUrl: string;
  readonly localPath: string;
  readonly ghostIds: readonly string[];
  readonly references: readonly string[];
  readonly mime: string;
  readonly sha256: string;
  readonly sizeBytes: number;
};

const slugify = (value: string): string =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function collectReferences(value: unknown, path: string, ghostId: string, result: AssetReference[]) {
  if (typeof value === "string") {
    for (const match of value.matchAll(URL_PATTERN)) {
      result.push({ remoteUrl: match[0], ghostId, path });
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectReferences(item, `${path}[${index}]`, ghostId, result));
    return;
  }
  if (typeof value !== "object" || value === null) return;
  const properties = Object.entries(value);
  const recordGhostId =
    typeof (value as { ghost?: unknown }).ghost === "string"
      ? slugify((value as { ghost: string }).ghost)
      : ghostId;
  for (const [key, child] of properties)
    collectReferences(child, `${path}.${key}`, recordGhostId, result);
}

function localPathFor(remoteUrl: string, ghostIds: readonly string[]): string {
  const fileName = basename(new URL(remoteUrl).pathname);
  const extension = extname(fileName).toLowerCase();
  if (fileName === "warn.png") return "assets/ghosts/shared/warn.png";
  const owner = ghostIds.length === 1 ? ghostIds[0]! : "shared";
  const folder = extension === ".mp3" ? "audio" : "tests";
  return `assets/ghosts/${owner}/${folder}/${fileName}`;
}

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Unable to download ${url}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function syncGhostAssets(root = repositoryRoot): Promise<readonly AssetEntry[]> {
  const sourcePath = resolve(root, "content/source/ghosts.json");
  const sourceText = readFileSync(sourcePath, "utf8");
  const source = JSON.parse(sourceText) as unknown;
  const references: AssetReference[] = [];
  collectReferences(source, "$", "shared", references);
  const mapPath = resolve(root, "assets/ghosts/remote-asset-map.json");
  if (references.length === 0 && existsSync(mapPath)) {
    const existing = JSON.parse(readFileSync(mapPath, "utf8")) as { assets?: AssetEntry[] };
    return existing.assets ?? [];
  }
  const grouped = new Map<string, AssetReference[]>();
  for (const reference of references) {
    const group = grouped.get(reference.remoteUrl) ?? [];
    group.push(reference);
    grouped.set(reference.remoteUrl, group);
  }

  const replacements = new Map<string, string>();
  const entries: AssetEntry[] = [];
  for (const [remoteUrl, groupedReferences] of [...grouped.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const ghostIds = [...new Set(groupedReferences.map((reference) => reference.ghostId))].sort();
    const localPath = localPathFor(remoteUrl, ghostIds);
    const relativeJsonPath = `../../${localPath}`;
    const data = await download(remoteUrl);
    const destination = resolve(root, localPath);
    mkdirSync(join(destination, ".."), { recursive: true });
    writeFileSync(destination, data);
    replacements.set(remoteUrl, relativeJsonPath);
    entries.push({
      remoteUrl,
      localPath: relativeJsonPath,
      ghostIds,
      references: groupedReferences.map((reference) => reference.path),
      mime: MIME_BY_EXTENSION[extname(localPath).toLowerCase()] ?? "application/octet-stream",
      sha256: createHash("sha256").update(data).digest("hex"),
      sizeBytes: data.byteLength,
    });
  }

  let updatedText = sourceText;
  for (const [remoteUrl, localPath] of replacements) updatedText = updatedText.replaceAll(remoteUrl, localPath);
  const updated = JSON.parse(updatedText) as unknown;
  if (JSON.stringify(updated).includes("http://") || JSON.stringify(updated).includes("https://")) {
    throw new Error("ghosts.json still contains a remote URL after asset replacement");
  }
  writeFileSync(sourcePath, updatedText, "utf8");

  mkdirSync(join(mapPath, ".."), { recursive: true });
  writeFileSync(
    mapPath,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        source: "content/source/ghosts.json",
        references: references.length,
        assets: entries,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  return entries;
}

if (isDirectScript(import.meta.url)) {
  const entries = await syncGhostAssets();
  process.stdout.write(`Synchronized ${entries.length} unique ghost assets.\n`);
}
