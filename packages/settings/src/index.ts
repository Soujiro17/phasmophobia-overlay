import { z } from "zod";
import { appSettingsSchema, type AppSettings, type Locale } from "@phasmo/domain";

export const SETTINGS_PACKAGE = "@phasmo/settings" as const;
export const SETTINGS_SCHEMA_VERSION = 1 as const;
export const SETTINGS_STORAGE_KEY = "phasmo-overlay.settings.v1" as const;
export const SETTINGS_BACKUP_KEY = `${SETTINGS_STORAGE_KEY}.backup` as const;
export const SETTINGS_TEMP_KEY = `${SETTINGS_STORAGE_KEY}.tmp` as const;

const accessibilitySchema = z
  .object({ reducedMotion: z.boolean(), highContrast: z.boolean() })
  .strict();

export const settingsDocumentSchema = z
  .object({
    schemaVersion: z.literal(SETTINGS_SCHEMA_VERSION),
    settings: appSettingsSchema,
    accessibility: accessibilitySchema,
  })
  .strict();
export type AccessibilitySettings = z.infer<typeof accessibilitySchema>;
export type SettingsDocument = z.infer<typeof settingsDocumentSchema>;

export const DEFAULT_SETTINGS: SettingsDocument = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  settings: {
    schemaVersion: 1,
    locale: "en",
    theme: "dark",
    overlay: {
      opacity: 1,
      scale: 1,
      position: { x: 0, y: 0 },
      // Startup must always be safe to operate; click-through is explicit Overlay mode.
      clickThrough: false,
    },
    hotkeys: {
      toggleOverlay: "CTRL+SHIFT+O",
      toggleInteraction: "CTRL+SHIFT+I",
      startStopHunt: "F6",
      startIncense: "F7",
      startCooldown: "F8",
      bpmTap: "F9",
      resetBpm: "CTRL+F9",
    },
    audio: { volume: 1, footsteps: "wood", muted: false, timerAudio: true },
    timers: { autoCooldown: false },
    bpmPrecision: 0.1,
    selectedMapId: null,
    displayMode: "borderless",
  },
  accessibility: { reducedMotion: false, highContrast: false },
};

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export class MemorySettingsStorage implements SettingsStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

const browserStorage = (): SettingsStorage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export type SettingsLoadReason = "empty" | "migrated" | "corrupt" | "future-schema" | "valid";
export interface SettingsLoadResult {
  settings: SettingsDocument;
  reason: SettingsLoadReason;
  migrated: boolean;
  recovered: boolean;
}

const objectRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * Convert the pre-versioned/partial shape used by early prototypes into v1.
 * Unknown values are deliberately ignored and validated against the v1 schema.
 */
export function migrateSettings(value: unknown): SettingsLoadResult {
  const source = objectRecord(value);
  if (!source) {
    return {
      settings: clone(DEFAULT_SETTINGS),
      reason: "corrupt",
      migrated: false,
      recovered: true,
    };
  }
  const version = source.schemaVersion;
  if (
    typeof version === "number" &&
    Number.isInteger(version) &&
    version > SETTINGS_SCHEMA_VERSION
  ) {
    return {
      settings: clone(DEFAULT_SETTINGS),
      reason: "future-schema",
      migrated: false,
      recovered: true,
    };
  }
  const candidate = {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    settings: {
      ...clone(DEFAULT_SETTINGS.settings),
      ...objectRecord(source.settings),
      overlay: {
        ...clone(DEFAULT_SETTINGS.settings.overlay),
        ...objectRecord(objectRecord(source.settings)?.overlay),
      },
      hotkeys: {
        ...clone(DEFAULT_SETTINGS.settings.hotkeys),
        ...objectRecord(objectRecord(source.settings)?.hotkeys),
      },
      audio: {
        ...clone(DEFAULT_SETTINGS.settings.audio),
        ...objectRecord(objectRecord(source.settings)?.audio),
      },
      timers: {
        ...clone(DEFAULT_SETTINGS.settings.timers),
        ...objectRecord(objectRecord(source.settings)?.timers),
      },
    },
    accessibility: {
      ...clone(DEFAULT_SETTINGS.accessibility),
      ...objectRecord(source.accessibility),
    },
  };
  // v0 stored settings at the document root. Keep this compatibility path small and explicit.
  if (!source.settings) {
    const legacy = source;
    candidate.settings = {
      ...candidate.settings,
      ...(typeof legacy.locale === "string" ? { locale: legacy.locale } : {}),
      ...(typeof legacy.theme === "string" ? { theme: legacy.theme } : {}),
      ...(typeof legacy.bpmPrecision === "number" ? { bpmPrecision: legacy.bpmPrecision } : {}),
    } as AppSettings;
  }
  const parsed = settingsDocumentSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      settings: clone(DEFAULT_SETTINGS),
      reason: "corrupt",
      migrated: false,
      recovered: true,
    };
  }
  const migrated =
    version !== SETTINGS_SCHEMA_VERSION || JSON.stringify(parsed.data) !== JSON.stringify(value);
  return {
    settings: parsed.data,
    reason: migrated ? "migrated" : "valid",
    migrated,
    recovered: false,
  };
}

export class SettingsStore {
  private readonly storage: SettingsStorage | undefined;
  private readonly key: string;
  private readonly backupKey: string;
  private readonly tempKey: string;
  private cached: SettingsDocument | null = null;

  constructor(options: { storage?: SettingsStorage; key?: string } = {}) {
    this.storage = options.storage ?? browserStorage();
    this.key = options.key ?? SETTINGS_STORAGE_KEY;
    this.backupKey = `${this.key}.backup`;
    this.tempKey = `${this.key}.tmp`;
  }

  load(): SettingsLoadResult {
    if (this.cached) {
      return { settings: clone(this.cached), reason: "valid", migrated: false, recovered: false };
    }
    let raw: string | null = null;
    try {
      raw = this.storage?.getItem(this.key) ?? null;
      if (!raw) {
        this.cached = clone(DEFAULT_SETTINGS);
        return { settings: clone(this.cached), reason: "empty", migrated: false, recovered: false };
      }
      const result = migrateSettings(JSON.parse(raw));
      this.cached = clone(result.settings);
      if (result.migrated || result.recovered) {
        this.write(result.settings, raw);
      }
      return result;
    } catch {
      this.cached = clone(DEFAULT_SETTINGS);
      if (raw !== null) {
        try {
          this.write(this.cached, raw);
        } catch {
          // Storage can be unavailable or quota constrained; defaults remain safe.
        }
      }
      return { settings: clone(this.cached), reason: "corrupt", migrated: false, recovered: true };
    }
  }

  save(settings: SettingsDocument | AppSettings): SettingsDocument {
    const document = settingsDocumentSchema.safeParse(
      "accessibility" in settings
        ? settings
        : {
            schemaVersion: SETTINGS_SCHEMA_VERSION,
            settings,
            accessibility: this.load().settings.accessibility,
          },
    );
    if (!document.success) throw new Error("Invalid settings cannot be persisted");
    this.write(document.data);
    this.cached = clone(document.data);
    return clone(document.data);
  }

  reset(): SettingsDocument {
    const defaults = clone(DEFAULT_SETTINGS);
    this.write(defaults);
    this.cached = defaults;
    return clone(defaults);
  }

  clear(): void {
    this.storage?.removeItem(this.key);
    this.storage?.removeItem(this.tempKey);
    this.cached = null;
  }

  private write(settings: SettingsDocument, previousRaw?: string): void {
    if (!this.storage) return;
    const serialized = JSON.stringify(settings);
    if (previousRaw !== undefined) this.storage.setItem(this.backupKey, previousRaw);
    // temp -> primary is the localStorage equivalent of an atomic replace.
    this.storage.setItem(this.tempKey, serialized);
    this.storage.setItem(this.key, this.storage.getItem(this.tempKey) ?? serialized);
    this.storage.removeItem(this.tempKey);
  }
}

export const createSettingsStore = (options?: ConstructorParameters<typeof SettingsStore>[0]) =>
  new SettingsStore(options);

export const isSupportedLocale = (value: unknown): value is Locale =>
  value === "en" || value === "es";

// Named aliases keep the boundary convenient for adapters that prefer functions over a class.
export const DEFAULT_APP_SETTINGS: AppSettings = DEFAULT_SETTINGS.settings;
export type Settings = SettingsDocument;
export const loadSettings = (store: SettingsStore): SettingsLoadResult => store.load();
export const saveSettings = (store: SettingsStore, settings: SettingsDocument): SettingsDocument =>
  store.save(settings);
export const resetSettings = (store: SettingsStore): SettingsDocument => store.reset();
