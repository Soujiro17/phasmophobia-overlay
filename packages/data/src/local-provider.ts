import {
  localeSchema,
  type ContentVersion,
  type CatalogProvenance,
  type Evidence,
  type GameMechanics,
  type Ghost,
  type Locale,
  type Map,
} from "@phasmo/domain";
import { validateContentSnapshot, type ContentSnapshot } from "./index.ts";

export type LocaleCatalog = Record<string, string>;

export interface PhasmoDataProvider {
  getGhosts(locale: Locale): Promise<Ghost[]>;
  getRawGhosts?(locale: Locale): Promise<import("./ghosts-json.ts").RawGhostRecord[]>;
  getEvidences(locale: Locale): Promise<Evidence[]>;
  getMaps(locale: Locale): Promise<Map[]>;
  getMechanics(): Promise<GameMechanics>;
  getContentVersion(): Promise<ContentVersion>;
  getCatalogProvenance(): Promise<CatalogProvenance>;
  getGhostById(id: string, locale: Locale): Promise<Ghost | undefined>;
  getEvidenceById(id: string, locale: Locale): Promise<Evidence | undefined>;
  getMapById(id: string, locale: Locale): Promise<Map | undefined>;
  getLocaleCatalog(locale: Locale): Promise<LocaleCatalog>;
}

export type LocalSnapshotLoader = () => unknown | Promise<unknown>;
export type DataProviderErrorCode = "snapshot-invalid" | "snapshot-unavailable";

export class DataProviderError extends Error {
  readonly code: DataProviderErrorCode;
  readonly cause: unknown;

  constructor(code: DataProviderErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "DataProviderError";
    this.code = code;
    this.cause = cause;
  }
}

const clone = <T>(value: T): T => structuredClone(value);
const byId = <T extends { id: string }>(left: T, right: T): number =>
  left.id.localeCompare(right.id);

export class LocalDataProvider implements PhasmoDataProvider {
  private readonly snapshot: ContentSnapshot;

  constructor(snapshot: unknown) {
    try {
      this.snapshot = validateContentSnapshot(snapshot);
    } catch (error) {
      throw new DataProviderError(
        "snapshot-invalid",
        "The local content snapshot failed runtime validation",
        error,
      );
    }
  }

  static fromJson(serialized: string): LocalDataProvider {
    try {
      return new LocalDataProvider(JSON.parse(serialized) as unknown);
    } catch (error) {
      if (error instanceof DataProviderError) throw error;
      throw new DataProviderError(
        "snapshot-invalid",
        "The local content snapshot is not valid JSON",
        error,
      );
    }
  }

  static async fromLoader(loader: LocalSnapshotLoader): Promise<LocalDataProvider> {
    let snapshot: unknown;
    try {
      snapshot = await loader();
    } catch (error) {
      throw new DataProviderError(
        "snapshot-unavailable",
        "The local content snapshot could not be loaded",
        error,
      );
    }
    return typeof snapshot === "string"
      ? LocalDataProvider.fromJson(snapshot)
      : new LocalDataProvider(snapshot);
  }

  private localeCatalog(locale: Locale): LocaleCatalog {
    const parsedLocale = localeSchema.safeParse(locale);
    const selectedLocale = parsedLocale.success ? parsedLocale.data : "en";
    return this.snapshot.locales[selectedLocale] ?? this.snapshot.locales.en;
  }

  async getGhosts(_locale: Locale): Promise<Ghost[]> {
    return clone([...this.snapshot.ghosts].sort(byId));
  }

  async getEvidences(_locale: Locale): Promise<Evidence[]> {
    return clone([...this.snapshot.evidences].sort(byId));
  }

  async getMaps(_locale: Locale): Promise<Map[]> {
    return clone([...this.snapshot.maps].sort(byId));
  }

  async getMechanics(): Promise<GameMechanics> {
    return clone(this.snapshot.mechanics);
  }

  async getContentVersion(): Promise<ContentVersion> {
    return clone(this.snapshot.contentVersion);
  }

  async getCatalogProvenance(): Promise<CatalogProvenance> {
    return clone(this.snapshot.provenance);
  }

  async getGhostById(id: string, _locale: Locale): Promise<Ghost | undefined> {
    const ghost = this.snapshot.ghosts.find((candidate) => candidate.id === id);
    return ghost ? clone(ghost) : undefined;
  }

  async getEvidenceById(id: string, _locale: Locale): Promise<Evidence | undefined> {
    const evidence = this.snapshot.evidences.find((candidate) => candidate.id === id);
    return evidence ? clone(evidence) : undefined;
  }

  async getMapById(id: string, _locale: Locale): Promise<Map | undefined> {
    const map = this.snapshot.maps.find((candidate) => candidate.id === id);
    return map ? clone(map) : undefined;
  }

  async getLocaleCatalog(locale: Locale): Promise<LocaleCatalog> {
    return clone(this.localeCatalog(locale));
  }
}
