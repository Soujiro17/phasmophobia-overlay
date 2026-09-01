import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { mapsJsonSchema, type RawMapRecord } from "../packages/data/src/maps-json.ts";
import { isDirectScript, repositoryRoot } from "./shared.ts";

type MapAssetEntry = {
  readonly remoteUrl: string;
  readonly localPath: string;
  readonly mapId: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly width: number;
  readonly height: number;
  readonly mime: "image/png";
};

const sha256 = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");

function pngDimensions(data: Uint8Array): { width: number; height: number } {
  if (
    data.length < 24 ||
    data[0] !== 0x89 ||
    data[1] !== 0x50 ||
    data[2] !== 0x4e ||
    data[3] !== 0x47
  ) {
    throw new Error("Map asset is not a PNG file");
  }
  const width = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(16);
  const height = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(20);
  if (!width || !height) throw new Error("Map asset has invalid PNG dimensions");
  return { width, height };
}

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Unable to download ${url}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

function replaceMapUrl(record: RawMapRecord, localPath: string): RawMapRecord {
  return { ...record, file_url: localPath };
}

export async function syncMapsAssets(root = repositoryRoot): Promise<readonly MapAssetEntry[]> {
  const sourcePath = existsSync(resolve(root, "content/source/maps.v2.json"))
    ? resolve(root, "content/source/maps.v2.json")
    : resolve(root, "content/source/maps.json");
  const outputPath = resolve(root, "content/source/maps.json");
  const sourceText = readFileSync(sourcePath, "utf8");
  const parsed = mapsJsonSchema.parse(JSON.parse(sourceText));
  if (parsed.every((record) => !/^https?:\/\//u.test(record.file_url))) {
    const existingPath = resolve(root, "assets/maps/remote-asset-map.json");
    if (existsSync(existingPath)) {
      const existing = JSON.parse(readFileSync(existingPath, "utf8")) as { assets?: MapAssetEntry[] };
      return existing.assets ?? [];
    }
    throw new Error("maps.json has only local URLs but its asset map is missing");
  }
  const assetsPath = resolve(root, "assets/maps");
  mkdirSync(assetsPath, { recursive: true });

  const entries: MapAssetEntry[] = [];
  const replacements = new Map<string, string>();
  for (const record of parsed) {
    const existing = replacements.get(record.file_url);
    if (existing) continue;
    const data = await download(record.file_url);
    const dimensions = pngDimensions(data);
    const fileName = `${record.div_id}${extname(basename(new URL(record.file_url).pathname)) || ".png"}`;
    const localAssetPath = `assets/maps/${fileName}`;
    writeFileSync(resolve(root, localAssetPath), data);
    const sourceRelativePath = `../../${localAssetPath}`;
    replacements.set(record.file_url, sourceRelativePath);
    entries.push({
      remoteUrl: record.file_url,
      localPath: sourceRelativePath,
      mapId: record.div_id,
      sha256: sha256(data),
      sizeBytes: data.byteLength,
      ...dimensions,
      mime: "image/png",
    });
  }

  const updated = parsed.map((record) => replaceMapUrl(record, replacements.get(record.file_url)!));
  if (JSON.stringify(updated).match(/https?:\/\//u)) {
    throw new Error("maps.json still contains a remote URL after asset replacement");
  }
  writeFileSync(outputPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
  writeFileSync(
    resolve(root, "assets/maps/remote-asset-map.json"),
    `${JSON.stringify({ schemaVersion: 1, source: "content/source/maps.json", assets: entries }, null, 2)}\n`,
    "utf8",
  );

  const manifestPath = resolve(root, "assets-manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    assets: Array<Record<string, unknown>>;
  };
  const mapIds = new Set(entries.map((entry) => `map-${entry.mapId}`));
  manifest.assets = manifest.assets.filter((asset) => !mapIds.has(String(asset.id)));
  manifest.assets.push(
    ...entries.map((entry) => ({
      id: `map-${entry.mapId}`,
      type: "map",
      source: entry.remoteUrl,
      localPath: entry.localPath.replace(/^\.\.\/\.\.\//u, ""),
      mime: entry.mime,
      sha256: entry.sha256,
      required: true,
      permission: {
        status: "external-permission-required",
        redistributable: false,
        recordPath: "docs/asset-permission-record.md",
      },
    })),
  );
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return entries;
}

if (isDirectScript(import.meta.url)) {
  const entries = await syncMapsAssets();
  process.stdout.write(`Synchronized ${entries.length} map assets.\n`);
}
