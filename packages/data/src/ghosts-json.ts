import {
  type ContentVersion,
  type CatalogProvenance,
  type Evidence,
  type GameMechanics,
  type Ghost,
  type Locale,
  type Map,
} from "@phasmo/domain";
import { z } from "zod";
import type { LocaleCatalog, PhasmoDataProvider } from "./local-provider.ts";

const rawWikiItemSchema = z
  .object({
    data: z.string(),
    note: z.string().optional(),
    is_0_evi: z.boolean().optional(),
    include_on_card: z.boolean().optional(),
  })
  .strict();

const rawTestSchema = z
  .object({
    type: z.string(),
    data: z.string(),
    definitive: z.boolean().optional(),
    image: z.union([z.string(), z.array(z.string()), z.null()]).optional(),
  })
  .strict();

const rawGhostSchema = z
  .object({
    ghost: z.string().trim().min(1),
    name: z.string().trim().min(1),
    min_speed: z.number().finite().positive(),
    max_speed: z.number().finite().positive().nullable(),
    alt_speed: z.number().finite().positive().nullable(),
    speed_is_range: z.boolean(),
    has_los: z.boolean(),
    hunt_sanity: z.string().trim().min(1),
    hunt_sanity_low: z.string().trim().min(1),
    hunt_sanity_high: z.string().trim().min(1),
    evidence: z.array(z.string().trim().min(1)),
    nightmare_evidence: z.union([z.array(z.string().trim().min(1)), z.string(), z.null()]),
    wiki: z
      .object({
        tells: z.array(rawWikiItemSchema),
        behaviors: z.array(rawWikiItemSchema),
        abilities: z.array(rawWikiItemSchema),
        hunt_sanity: z.array(rawWikiItemSchema),
        hunt_speed: z.array(rawWikiItemSchema),
        evidence: z.array(rawWikiItemSchema),
        confirmation_tests: z.array(rawTestSchema),
        elimination_tests: z.array(rawTestSchema),
      })
      .strict(),
  })
  .strict();

export const ghostsJsonSchema = z
  .object({
    ghosts: z.array(rawGhostSchema).min(1),
    version: z.string().trim().min(1),
    journal_type: z.string().trim().min(1),
    evidence: z.record(z.string().trim().min(1), z.string().trim().min(1)),
  })
  .strict();

export type RawGhostWikiItem = z.infer<typeof rawWikiItemSchema>;
export type RawGhostTest = z.infer<typeof rawTestSchema>;
export type RawGhostRecord = z.infer<typeof rawGhostSchema>;
export type GhostsJsonPayload = z.infer<typeof ghostsJsonSchema>;

export interface GhostsJsonProviderOptions {
  readonly maps: readonly Map[];
  readonly mechanics: GameMechanics;
  readonly sourcePath?: string;
}

export class GhostsJsonDataError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "GhostsJsonDataError";
    this.cause = cause;
  }
}

const clone = <T>(value: T): T => structuredClone(value);

export const slugify = (value: string): string =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const evidenceIds: Readonly<Record<string, string>> = {
  "EMF 5": "emf-level-5",
  Ultraviolet: "ultraviolet",
  Writing: "ghost-writing",
  Freezing: "freezing-temperatures",
  DOTs: "dots-projector",
  "Ghost Orbs": "ghost-orbs",
  "Spirit Box": "spirit-box",
};

const evidenceIcons: Readonly<Record<string, string>> = {
  "emf-level-5": "emf-5",
  ultraviolet: "ultravioleta",
  "ghost-writing": "escritura-fantasma",
  "freezing-temperatures": "temperaturas-heladas",
  "dots-projector": "dots",
  "ghost-orbs": "orbes-espectrales",
  "spirit-box": "caja-espectral",
};

const toEvidenceId = (value: string): string => evidenceIds[value] ?? slugify(value);

const parsePercentage = (value: string): number => {
  const parsed = Number.parseFloat(value.replace("%", "").replace(",", "."));
  return Number.isFinite(parsed) ? Math.min(100, Math.max(0, parsed)) : 0;
};

const localized = (value: string) => ({ en: value, es: value });

const wikiItems = (
  ghostId: string,
  kind: "tell" | "behavior" | "ability",
  values: readonly RawGhostWikiItem[],
) =>
  values.map((item, index) => ({
    id: `${ghostId}-${kind}-${index + 1}`,
    name: localized(kind),
    description: localized(item.data),
  }));

const wikiTests = (
  ghostId: string,
  kind: "confirmation" | "elimination",
  values: readonly RawGhostTest[],
) =>
  values.map((item, index) => ({
    kind,
    id: `${ghostId}-${kind}-test-${index + 1}`,
    description: localized(item.data),
  }));

export function toDomainGhost(record: RawGhostRecord): Ghost {
  const id = slugify(record.ghost);
  const min = parsePercentage(record.hunt_sanity_low);
  const max = parsePercentage(record.hunt_sanity_high);
  return {
    id,
    name: localized(record.name),
    evidenceIds: record.evidence.map(toEvidenceId),
    speed: {
      base: record.min_speed,
      min: record.min_speed,
      max: record.max_speed ?? record.min_speed,
      ...(record.alt_speed !== null ? { alternate: [record.alt_speed] } : {}),
      hasLos: record.has_los,
    },
    huntSanity: { min: Math.min(min, max), max: Math.max(min, max) },
    abilities: wikiItems(id, "ability", record.wiki.abilities),
    behaviors: wikiItems(id, "behavior", record.wiki.behaviors),
    tells: wikiItems(id, "tell", record.wiki.tells),
    confirmationTests: wikiTests(
      id,
      "confirmation",
      record.wiki.confirmation_tests,
    ) as Ghost["confirmationTests"],
    eliminationTests: wikiTests(
      id,
      "elimination",
      record.wiki.elimination_tests,
    ) as Ghost["eliminationTests"],
    tips: [],
  };
}

function parsePayload(value: unknown): GhostsJsonPayload {
  const parsed = ghostsJsonSchema.safeParse(value);
  if (!parsed.success) {
    throw new GhostsJsonDataError(
      `ghosts.json failed validation: ${parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`,
      parsed.error,
    );
  }
  return parsed.data;
}

export class GhostsJsonDataProvider implements PhasmoDataProvider {
  private readonly payload: GhostsJsonPayload;
  private readonly maps: readonly Map[];
  private readonly mechanics: GameMechanics;
  private readonly ghosts: readonly Ghost[];
  private readonly evidences: readonly Evidence[];

  constructor(value: unknown, options: GhostsJsonProviderOptions) {
    this.payload = parsePayload(value);
    this.maps = clone(options.maps);
    this.mechanics = clone(options.mechanics);
    this.ghosts = this.payload.ghosts.map(toDomainGhost).sort((a, b) => a.id.localeCompare(b.id));
    this.evidences = Object.entries(this.payload.evidence)
      .map(([name, spanishName]) => {
        const id = toEvidenceId(name);
        return {
          id,
          name: { en: name, es: spanishName },
          kind: "standard" as const,
          ...(evidenceIcons[id] ? { icon: evidenceIcons[id] } : {}),
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  static fromJson(serialized: string, options: GhostsJsonProviderOptions): GhostsJsonDataProvider {
    try {
      return new GhostsJsonDataProvider(JSON.parse(serialized) as unknown, options);
    } catch (error) {
      if (error instanceof GhostsJsonDataError) throw error;
      throw new GhostsJsonDataError("ghosts.json is not valid JSON", error);
    }
  }

  async getGhosts(_locale: Locale): Promise<Ghost[]> {
    return clone(Array.from(this.ghosts));
  }

  async getRawGhosts(_locale: Locale): Promise<RawGhostRecord[]> {
    return clone(this.payload.ghosts);
  }

  async getEvidences(_locale: Locale): Promise<Evidence[]> {
    return clone(Array.from(this.evidences));
  }

  async getMaps(_locale: Locale): Promise<Map[]> {
    return clone([...this.maps]);
  }

  async getMechanics(): Promise<GameMechanics> {
    return clone(this.mechanics);
  }

  async getContentVersion(): Promise<ContentVersion> {
    return {
      schemaVersion: 1,
      sourceVersion: this.payload.version,
      extractedAt: "2026-08-31T00:00:00+00:00",
      payloadSha256: "0".repeat(64),
    };
  }

  async getCatalogProvenance(): Promise<CatalogProvenance> {
    return {
      catalogId: `ghosts-json-${slugify(this.payload.version)}`,
      curatedAt: "2026-08-31T00:00:00+00:00",
      confidence: "medium",
      sources: [
        {
          id: "ghosts-json",
          name: this.sourcePath,
          retrievedAt: "2026-08-31T00:00:00+00:00",
          scope: "Raw ghost journal data",
          confidence: "medium",
        },
      ],
      limitations: [],
    };
  }

  async getGhostById(id: string, _locale: Locale): Promise<Ghost | undefined> {
    const ghost = this.ghosts.find((candidate) => candidate.id === id);
    return ghost ? clone(ghost) : undefined;
  }

  async getEvidenceById(id: string, _locale: Locale): Promise<Evidence | undefined> {
    const evidence = this.evidences.find((candidate) => candidate.id === id);
    return evidence ? clone(evidence) : undefined;
  }

  async getMapById(id: string, _locale: Locale): Promise<Map | undefined> {
    const map = this.maps.find((candidate) => candidate.id === id);
    return map ? clone(map) : undefined;
  }

  async getLocaleCatalog(locale: Locale): Promise<LocaleCatalog> {
    const catalog: Record<string, string> = {};
    for (const ghost of this.payload.ghosts) catalog[`ghost.${slugify(ghost.ghost)}.name`] = ghost.name;
    for (const [name, spanishName] of Object.entries(this.payload.evidence)) {
      const id = toEvidenceId(name);
      catalog[`evidence.${id}.name`] = locale === "es" ? spanishName : name;
    }
    return catalog;
  }

  private get sourcePath(): string {
    return "content/source/ghosts.json";
  }
}
