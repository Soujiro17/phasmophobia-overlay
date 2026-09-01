import {
  contentVersionSchema,
  catalogProvenanceSchema,
  evidenceSchema,
  gameMechanicsSchema,
  ghostSchema,
  mapSchema,
  type ContentVersion,
} from "@phasmo/domain";
import { z } from "zod";

export const DATA_PACKAGE = "@phasmo/data" as const;

/** Ghost IDs supported by the catalog snapshot and candidate engine. */
export const SUPPORTED_GHOST_IDS = [
  "aswang",
  "banshee",
  "dayan",
  "deildegast",
  "demon",
  "deogen",
  "gallu",
  "goryo",
  "hantu",
  "jinn",
  "kormos",
  "mare",
  "mimic",
  "moroi",
  "myling",
  "obake",
  "obambo",
  "oni",
  "onryo",
  "phantom",
  "poltergeist",
  "raiju",
  "revenant",
  "shade",
  "spirit",
  "thaye",
  "the-twins",
  "yokai",
  "yurei",
  "wraith",
] as const;

const id = z.string().trim().min(1);
const text = z.string().trim().min(1);
const localizedText = z.object({ en: text, es: text }).strict();
const sourceSpeed = z
  .object({
    base: z.number().finite().positive(),
    min: z.number().finite().positive(),
    max: z.number().finite().positive(),
    alternate: z.array(z.number().finite().positive()).optional(),
    los_acceleration: z.number().finite().nonnegative().optional(),
  })
  .strict();
const sourceSanity = z
  .object({
    min: z.number().finite().min(0).max(100),
    max: z.number().finite().min(0).max(100),
    special: z
      .object({
        min: z.number().finite().min(0).max(100),
        max: z.number().finite().min(0).max(100),
      })
      .strict()
      .optional(),
  })
  .strict();
const sourceDescription = z
  .object({ id, name: localizedText, description: localizedText })
  .strict();
const sourceTest = z.object({ id, description: localizedText }).strict();

const sourceEvidenceSchema = z
  .object({
    id,
    name: localizedText,
    kind: z.enum(["standard", "forced", "special"]),
    icon: id.optional(),
  })
  .strict();
const sourceGhostSchema = z
  .object({
    id,
    name: localizedText,
    evidence_ids: z.array(id).min(1),
    forced_evidence_ids: z.array(id).optional(),
    special_evidence_ids: z.array(id).optional(),
    speed: sourceSpeed,
    hunt_sanity: sourceSanity,
    abilities: z.array(sourceDescription),
    behaviors: z.array(sourceDescription),
    tells: z.array(sourceDescription),
    confirmation_tests: z.array(sourceTest),
    elimination_tests: z.array(sourceTest),
    tips: z.array(localizedText),
    icon: id.optional(),
  })
  .strict();
const sourceFloorSchema = z
  .object({
    id,
    name: localizedText,
    image_asset_id: id,
    width: z.number().positive(),
    height: z.number().positive(),
  })
  .strict();
const sourceMarkerSchema = z
  .object({
    id,
    kind: z.enum([
      "you-are-here",
      "room",
      "cursed-object",
      "hiding-spot",
      "loop-spot",
      "ghost-room",
      "favorite-hiding-place",
    ]),
    label: localizedText.optional(),
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
    floor_id: id,
  })
  .strict();
const sourceMapSchema = z
  .object({
    id,
    name: localizedText,
    size: z.enum(["small", "medium", "large"]),
    floors: z.array(sourceFloorSchema).min(1),
    markers: z.array(sourceMarkerSchema),
  })
  .strict();
const localeCatalogSchema = z.record(id, text);

export const sourcePayloadSchema = z
  .object({
    schema_version: z.number().int().positive(),
    source_version: id,
    extracted_at: z.string().datetime({ offset: true }),
    evidences: z.array(sourceEvidenceSchema),
    ghosts: z.array(sourceGhostSchema),
    maps: z.array(sourceMapSchema),
    mechanics: gameMechanicsSchema,
    provenance: catalogProvenanceSchema,
    locales: z.object({ en: localeCatalogSchema, es: localeCatalogSchema }).strict(),
  })
  .strict();
export type SourcePayload = z.infer<typeof sourcePayloadSchema>;

export const contentSnapshotSchema = z
  .object({
    contentVersion: contentVersionSchema,
    evidences: z.array(evidenceSchema),
    ghosts: z.array(ghostSchema),
    maps: z.array(mapSchema),
    mechanics: gameMechanicsSchema,
    provenance: catalogProvenanceSchema,
    locales: z.object({ en: localeCatalogSchema, es: localeCatalogSchema }).strict(),
  })
  .strict();
export type ContentSnapshot = z.infer<typeof contentSnapshotSchema>;

export class ContentValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Content validation failed: ${issues.join("; ")}`);
    this.name = "ContentValidationError";
    this.issues = issues;
  }
}

const issuePath = (path: readonly PropertyKey[], message: string): string =>
  `${path.length > 0 ? `${path.join(".")}: ` : ""}${message}`;

const duplicateIds = (values: readonly string[], label: string): string[] => {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates].sort().map((value) => `${label} ID is duplicated: ${value}`);
};

const crossValidate = (snapshot: ContentSnapshot): string[] => {
  const issues: string[] = [];
  const actualGhostIds = new Set(snapshot.ghosts.map((ghost) => ghost.id));
  for (const ghostId of SUPPORTED_GHOST_IDS) {
    if (!actualGhostIds.has(ghostId)) issues.push(`Missing supported ghost: ${ghostId}`);
  }
  for (const ghostId of actualGhostIds) {
    if (!(SUPPORTED_GHOST_IDS as readonly string[]).includes(ghostId)) {
      issues.push(`Unsupported ghost entry: ${ghostId}`);
    }
  }
  const evidenceIds = new Set(snapshot.evidences.map((evidence) => evidence.id));
  issues.push(
    ...duplicateIds(
      snapshot.evidences.map((evidence) => evidence.id),
      "Evidence",
    ),
  );
  issues.push(
    ...duplicateIds(
      snapshot.ghosts.map((ghost) => ghost.id),
      "Ghost",
    ),
  );
  issues.push(
    ...duplicateIds(
      snapshot.maps.map((map) => map.id),
      "Map",
    ),
  );

  const behaviorIds: string[] = [];
  for (const ghost of snapshot.ghosts) {
    if (ghost.abilities.length === 0) issues.push(`Ghost ${ghost.id} must have an ability`);
    if (ghost.behaviors.length === 0) issues.push(`Ghost ${ghost.id} must have a behavior`);
    if (ghost.tells.length === 0) issues.push(`Ghost ${ghost.id} must have a tell`);
    if (ghost.confirmationTests.length === 0) {
      issues.push(`Ghost ${ghost.id} must have a confirmation test`);
    }
    if (ghost.eliminationTests.length === 0) {
      issues.push(`Ghost ${ghost.id} must have an elimination test`);
    }
    for (const evidenceId of [
      ...ghost.evidenceIds,
      ...(ghost.forcedEvidenceIds ?? []),
      ...(ghost.specialEvidenceIds ?? []),
    ]) {
      if (!evidenceIds.has(evidenceId)) {
        issues.push(`Ghost ${ghost.id} references missing evidence: ${evidenceId}`);
      }
    }
    behaviorIds.push(...ghost.behaviors.map((behavior) => behavior.id));
  }
  issues.push(...duplicateIds(behaviorIds, "Behavior"));

  for (const map of snapshot.maps) {
    const floorIds = new Set(map.floors.map((floor) => floor.id));
    issues.push(
      ...duplicateIds(
        map.floors.map((floor) => floor.id),
        `Map ${map.id} floor`,
      ),
    );
    issues.push(
      ...duplicateIds(
        map.markers.map((marker) => marker.id),
        `Map ${map.id} marker`,
      ),
    );
    for (const marker of map.markers) {
      if (!floorIds.has(marker.floorId)) {
        issues.push(
          `Map ${map.id} marker ${marker.id} references missing floor: ${marker.floorId}`,
        );
      }
    }
  }

  const enKeys = Object.keys(snapshot.locales.en).sort();
  const esKeys = Object.keys(snapshot.locales.es).sort();
  if (JSON.stringify(enKeys) !== JSON.stringify(esKeys)) {
    issues.push("Locale catalogs must contain the same keys");
  }
  return issues;
};

export function validateContentSnapshot(value: unknown): ContentSnapshot {
  const parsed = contentSnapshotSchema.safeParse(value);
  if (!parsed.success) {
    throw new ContentValidationError(
      parsed.error.issues.map((issue) => issuePath(issue.path, issue.message)),
    );
  }
  const issues = crossValidate(parsed.data);
  if (issues.length > 0) throw new ContentValidationError(issues);
  return parsed.data;
}

export function normalizeContent(value: unknown, payloadSha256: string): ContentSnapshot {
  const parsedSource = sourcePayloadSchema.safeParse(value);
  if (!parsedSource.success) {
    throw new ContentValidationError(
      parsedSource.error.issues.map((issue) => issuePath(issue.path, issue.message)),
    );
  }
  const source = parsedSource.data;
  const normalized = {
    contentVersion: {
      schemaVersion: source.schema_version,
      sourceVersion: source.source_version,
      extractedAt: source.extracted_at,
      payloadSha256,
    } satisfies ContentVersion,
    evidences: source.evidences,
    ghosts: source.ghosts.map((ghost) => ({
      id: ghost.id,
      name: ghost.name,
      evidenceIds: ghost.evidence_ids,
      ...(ghost.forced_evidence_ids ? { forcedEvidenceIds: ghost.forced_evidence_ids } : {}),
      ...(ghost.special_evidence_ids ? { specialEvidenceIds: ghost.special_evidence_ids } : {}),
      speed: {
        base: ghost.speed.base,
        min: ghost.speed.min,
        max: ghost.speed.max,
        ...(ghost.speed.alternate ? { alternate: ghost.speed.alternate } : {}),
        ...(ghost.speed.los_acceleration !== undefined
          ? { losAcceleration: ghost.speed.los_acceleration }
          : {}),
      },
      huntSanity: ghost.hunt_sanity,
      abilities: ghost.abilities,
      behaviors: ghost.behaviors,
      tells: ghost.tells,
      confirmationTests: ghost.confirmation_tests.map((test) => ({
        ...test,
        kind: "confirmation" as const,
      })),
      eliminationTests: ghost.elimination_tests.map((test) => ({
        ...test,
        kind: "elimination" as const,
      })),
      tips: ghost.tips,
      ...(ghost.icon ? { icon: ghost.icon } : {}),
    })),
    maps: source.maps.map((map) => ({
      id: map.id,
      name: map.name,
      size: map.size,
      floors: map.floors.map((floor) => ({
        id: floor.id,
        name: floor.name,
        imageAssetId: floor.image_asset_id,
        width: floor.width,
        height: floor.height,
      })),
      markers: map.markers.map((marker) => ({
        id: marker.id,
        kind: marker.kind,
        ...(marker.label ? { label: marker.label } : {}),
        x: marker.x,
        y: marker.y,
        floorId: marker.floor_id,
      })),
    })),
    mechanics: source.mechanics,
    provenance: source.provenance,
    locales: source.locales,
  };
  return validateContentSnapshot(normalized);
}

export const assetPermissionSchema = z
  .object({
    status: z.enum(["original-authored", "external-permission-required"]),
    redistributable: z.boolean(),
    recordPath: id,
  })
  .strict();
export type AssetPermission = z.infer<typeof assetPermissionSchema>;

export const assetEntrySchema = z
  .object({
    id,
    type: z.enum(["icon", "audio", "map"]),
    source: id,
    localPath: id,
    mime: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i),
    required: z.boolean(),
    permission: assetPermissionSchema,
  })
  .strict();
export type AssetEntry = z.infer<typeof assetEntrySchema>;

export const assetManifestSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    sourceVersion: id,
    extractedAt: z.string().datetime({ offset: true }),
    assets: z.array(assetEntrySchema),
  })
  .strict();
export type AssetManifest = z.infer<typeof assetManifestSchema>;

export function validateAssetManifest(value: unknown): AssetManifest {
  const parsed = assetManifestSchema.safeParse(value);
  if (!parsed.success) {
    throw new ContentValidationError(
      parsed.error.issues.map((issue) => issuePath(issue.path, issue.message)),
    );
  }
  const issues = [
    ...duplicateIds(
      parsed.data.assets.map((asset) => asset.id),
      "Asset",
    ),
    ...duplicateIds(
      parsed.data.assets.map((asset) => asset.localPath),
      "Asset path",
    ),
    ...duplicateIds(
      parsed.data.assets.map((asset) => asset.sha256),
      "Asset checksum",
    ),
  ];
  if (issues.length > 0) throw new ContentValidationError(issues);
  return parsed.data;
}

export {
  DataProviderError,
  LocalDataProvider,
  type DataProviderErrorCode,
  type LocaleCatalog,
  type LocalSnapshotLoader,
  type PhasmoDataProvider,
} from "./local-provider.ts";

export {
  GhostsJsonDataError,
  GhostsJsonDataProvider,
  ghostsJsonSchema,
  slugify,
  toDomainGhost,
  type GhostsJsonPayload,
  type GhostsJsonProviderOptions,
  type RawGhostRecord,
  type RawGhostTest,
  type RawGhostWikiItem,
} from "./ghosts-json.ts";

export {
  MapsJsonDataError,
  MapsJsonDataProvider,
  mapsJsonSchema,
  type MapsJsonProviderOptions,
  type RawMapRecord,
} from "./maps-json.ts";

export {
  WikiJsonDataError,
  WikiJsonDataProvider,
  wikiJsonSchema,
  type WikiEntry,
  type WikiJsonPayload,
  type WikiJsonProviderOptions,
} from "./wiki-json.ts";
