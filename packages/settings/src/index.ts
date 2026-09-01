import { z } from "zod";
import {
  appSettingsSchema,
  createDefaultLayout,
  layoutDocumentV2Schema,
  readLayoutDocument,
  RESCUE_SHORTCUT,
  type AppSettings,
  type LayoutDocumentV2,
  type LayoutReadResult,
  type Locale,
  type MonitorContext,
  type HotkeyAction,
  type HotkeySettings,
} from "@phasmo/domain";

export const SETTINGS_PACKAGE = "@phasmo/settings" as const;
export const SETTINGS_SCHEMA_VERSION = 1 as const;
export const SETTINGS_STORAGE_KEY = "phasmo-overlay.settings.v1" as const;
export const SETTINGS_BACKUP_KEY = `${SETTINGS_STORAGE_KEY}.backup` as const;
export const SETTINGS_TEMP_KEY = `${SETTINGS_STORAGE_KEY}.tmp` as const;
export const LAYOUT_STORAGE_KEY = "phasmo-overlay.layout.v2" as const;
export const LAYOUT_BACKUP_KEY = `${LAYOUT_STORAGE_KEY}.backup` as const;
export const LAYOUT_TEMP_KEY = `${LAYOUT_STORAGE_KEY}.tmp` as const;
export const RESERVED_SHORTCUTS = [RESCUE_SHORTCUT] as const;
export type ReservedShortcut = (typeof RESERVED_SHORTCUTS)[number];

const HOTKEY_ACTION_FIELDS = [
  "toggleOverlay",
  "toggleInteraction",
  "hideEvidence",
  "hideTimerHunt",
  "hideTimerIncense",
  "hideTimerCooldown",
  "hideBpm",
  "hideControls",
  "hideMaps",
  "toggleHunt",
  "resetHunt",
  "toggleIncense",
  "resetIncense",
  "toggleCooldown",
  "resetCooldown",
  "startBpm",
  "bpmTap",
  "stopBpm",
  "resetBpm",
] as const satisfies readonly (keyof HotkeySettings)[];
const objectRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** Canonicalize user-entered shortcuts before comparing or persisting them. */
export function normalizeShortcut(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  return normalized.length > 0 ? normalized : null;
}

export const isReservedShortcut = (value: unknown): value is ReservedShortcut =>
  normalizeShortcut(value) === RESCUE_SHORTCUT;

export type HotkeyValidation = Readonly<{
  valid: boolean;
  conflicts: readonly HotkeyAction[];
  reserved: readonly HotkeyAction[];
}>;

/** Validate duplicate and rescue-reserved bindings without touching persisted state. */
export function validateHotkeySettings(value: unknown): HotkeyValidation {
  const source = objectRecord(value);
  if (!source) return { valid: false, conflicts: [], reserved: [] };
  const conflicts: HotkeyAction[] = [];
  const reserved: HotkeyAction[] = [];
  const seen = new Map<string, HotkeyAction>();
  for (const action of HOTKEY_ACTION_FIELDS) {
    const shortcut = normalizeShortcut(source[action]);
    if (!shortcut) continue;
    if (shortcut === RESCUE_SHORTCUT) reserved.push(action as HotkeyAction);
    const owner = seen.get(shortcut);
    if (owner) {
      conflicts.push(owner, action as HotkeyAction);
    } else {
      seen.set(shortcut, action as HotkeyAction);
    }
  }
  return {
    valid:
      conflicts.length === 0 && reserved.length === 0 &&
      HOTKEY_ACTION_FIELDS.every((action) => normalizeShortcut(source[action]) !== null),
    conflicts: [...new Set(conflicts)],
    reserved,
  };
}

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
    locale: "es",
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
      // Ctrl+Shift+I is reserved for native interaction rescue.
      toggleInteraction: "CTRL+SHIFT+P",
      hideEvidence: "CTRL+ALT+1",
      hideTimerHunt: "CTRL+ALT+2",
      hideTimerIncense: "CTRL+ALT+3",
      hideTimerCooldown: "CTRL+ALT+4",
      hideBpm: "CTRL+ALT+5",
      hideControls: "CTRL+ALT+6",
      hideMaps: "CTRL+ALT+7",
      toggleHunt: "F6",
      resetHunt: "CTRL+F6",
      toggleIncense: "F7",
      resetIncense: "CTRL+F7",
      toggleCooldown: "F8",
      resetCooldown: "CTRL+F8",
      startBpm: "F10",
      bpmTap: "F9",
      stopBpm: "SHIFT+F9",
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

function repairHotkeySettings(
  raw: Record<string, unknown> | null | undefined,
): { hotkeys: HotkeySettings; migrated: boolean } {
  const source = raw ?? {};
  const hotkeys = {} as Record<keyof HotkeySettings, string>;
  const occupied = new Set<string>(RESERVED_SHORTCUTS);
  const unresolved: (keyof HotkeySettings)[] = [];
  let migrated = false;

  // Keep every explicit, unique, non-reserved binding first. This prevents a
  // repaired field from stealing a valid binding owned by another action.
  for (const action of HOTKEY_ACTION_FIELDS) {
    const legacyValue =
      action === "toggleHunt"
        ? (source.startHunt ?? source.startStopHunt)
        : action === "toggleIncense"
          ? source.startIncense
          : action === "toggleCooldown"
            ? source.startCooldown
            : undefined;
    const explicit = normalizeShortcut(source[action] ?? legacyValue);
    if (explicit && !occupied.has(explicit)) {
      occupied.add(explicit);
      hotkeys[action] = explicit;
    } else {
      unresolved.push(action);
      if (source[action] !== undefined) migrated = true;
    }
  }

  for (const action of unresolved) {
    const preferred = normalizeShortcut(DEFAULT_SETTINGS.settings.hotkeys[action]);
    if (preferred && !occupied.has(preferred)) {
      occupied.add(preferred);
      hotkeys[action] = preferred;
      if (source[action] !== preferred) migrated = true;
      continue;
    }
    // A deterministic generated fallback retains all previously valid user
    // bindings when several legacy actions collide with defaults.
    let suffix = 1;
    let fallback = `CTRL+ALT+SHIFT+${suffix}`;
    while (occupied.has(fallback)) {
      suffix += 1;
      fallback = `CTRL+ALT+SHIFT+${suffix}`;
    }
    occupied.add(fallback);
    hotkeys[action] = fallback;
    migrated = true;
  }
  return { hotkeys: hotkeys as HotkeySettings, migrated };
}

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
  const sourceSettings = objectRecord(source.settings);
  const repairedHotkeys = repairHotkeySettings(
    objectRecord(sourceSettings?.hotkeys) ?? objectRecord(source.hotkeys),
  );
  const candidate = {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    settings: {
      ...clone(DEFAULT_SETTINGS.settings),
      ...objectRecord(source.settings),
      overlay: {
        ...clone(DEFAULT_SETTINGS.settings.overlay),
        ...objectRecord(objectRecord(source.settings)?.overlay),
      },
      hotkeys: repairedHotkeys.hotkeys,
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
    repairedHotkeys.migrated ||
    version !== SETTINGS_SCHEMA_VERSION ||
    JSON.stringify(parsed.data) !== JSON.stringify(value);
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
    const candidate =
      "accessibility" in settings
        ? clone(settings)
        : {
            schemaVersion: SETTINGS_SCHEMA_VERSION,
            settings: clone(settings),
            accessibility: this.load().settings.accessibility,
          };
    const hotkeys = candidate.settings.hotkeys as unknown as Record<string, unknown>;
    const normalized = Object.fromEntries(
      HOTKEY_ACTION_FIELDS.map((action) => [action, normalizeShortcut(hotkeys[action])]),
    );
    const seen = new Set<string>();
    for (const action of HOTKEY_ACTION_FIELDS) {
      const shortcut = normalized[action];
      if (!shortcut || seen.has(shortcut)) {
        throw new Error("Duplicate or empty hotkey cannot be persisted");
      }
      if (shortcut === RESCUE_SHORTCUT) {
        if (action !== "toggleInteraction")
          throw new Error("Ctrl+Shift+I is reserved for interaction rescue");
        normalized[action] = DEFAULT_SETTINGS.settings.hotkeys.toggleInteraction;
      }
      const repaired = normalized[action]!;
      if (seen.has(repaired)) throw new Error("Reserved hotkey collides with another binding");
      seen.add(repaired);
      hotkeys[action] = repaired;
    }
    const document = settingsDocumentSchema.safeParse(candidate);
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

export type LayoutPersistenceResult = LayoutReadResult;

export interface LayoutStoreOptions {
  storage?: SettingsStorage;
  key?: string;
  backupKey?: string;
  tempKey?: string;
  debounceMs?: number;
}

/**
 * Platform-neutral persistence seam for the native panel layout.
 *
 * The storage adapter is deliberately synchronous like localStorage, while the
 * public API is async-compatible with the native app-data implementation. All
 * reads pass through the P0 parser before a LayoutDocumentV2 is exposed.
 */
export class LayoutStore {
  private readonly storage: SettingsStorage | undefined;
  private readonly key: string;
  private readonly backupKey: string;
  private readonly tempKey: string;
  private readonly debounceMs: number;
  private pending: LayoutDocumentV2 | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: LayoutStoreOptions = {}) {
    this.storage = options.storage ?? browserStorage();
    this.key = options.key ?? LAYOUT_STORAGE_KEY;
    this.backupKey = options.backupKey ?? `${this.key}.backup`;
    this.tempKey = options.tempKey ?? `${this.key}.tmp`;
    this.debounceMs = options.debounceMs ?? 250;
    if (!Number.isFinite(this.debounceMs) || this.debounceMs < 0) {
      throw new Error("Layout debounce must be a finite non-negative number");
    }
  }

  /** Raw read is kept as an IPC-compatible seam; callers should prefer load(). */
  async read(): Promise<unknown | null> {
    const raw = this.storage?.getItem(this.key) ?? null;
    if (raw === null) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }

  async load(monitor: MonitorContext): Promise<LayoutPersistenceResult> {
    let raw: string | null = null;
    let value: unknown;
    try {
      raw = this.storage?.getItem(this.key) ?? null;
      const parsed = raw === null ? null : JSON.parse(raw);
      value = raw !== null && parsed === null ? "<empty-layout>" : parsed;
    } catch {
      value = "<malformed-layout>";
    }
    const result = readLayoutDocument(value, monitor);
    if (raw !== null && (result.recovered || result.migrated || result.reason === "normalized")) {
      this.writeAtomically(result.document, raw);
    }
    return result;
  }

  /** Persist only a strictly parsed V2 document, using temp -> primary replacement. */
  async write(document: LayoutDocumentV2): Promise<void> {
    const parsed = layoutDocumentV2Schema.safeParse(document);
    if (!parsed.success) throw new Error("Invalid layout cannot be persisted");
    await this.flush();
    this.writeAtomically(parsed.data);
  }

  /** Coalesce frequent drag/resize updates; callers flush on hide/reset/shutdown. */
  scheduleWrite(document: LayoutDocumentV2, debounceMs = this.debounceMs): void {
    const parsed = layoutDocumentV2Schema.safeParse(document);
    if (!parsed.success) throw new Error("Invalid layout cannot be persisted");
    if (!Number.isFinite(debounceMs) || debounceMs < 0) {
      throw new Error("Layout debounce must be a finite non-negative number");
    }
    this.pending = clone(parsed.data);
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, debounceMs);
  }

  async flush(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.pending === null) return;
    const pending = this.pending;
    this.pending = null;
    this.writeAtomically(pending);
  }

  /** Reset clears the old document/backup and writes current-monitor defaults. */
  async reset(monitor: MonitorContext): Promise<LayoutDocumentV2> {
    await this.flush();
    this.storage?.removeItem(this.key);
    this.storage?.removeItem(this.backupKey);
    this.storage?.removeItem(this.tempKey);
    const defaults = createDefaultLayout(monitor);
    await this.write(defaults);
    return clone(defaults);
  }

  async clear(): Promise<void> {
    await this.flush();
    this.storage?.removeItem(this.key);
    this.storage?.removeItem(this.backupKey);
    this.storage?.removeItem(this.tempKey);
  }

  private writeAtomically(document: LayoutDocumentV2, previousRaw?: string): void {
    if (!this.storage) return;
    const serialized = JSON.stringify(document);
    if (previousRaw !== undefined) this.storage.setItem(this.backupKey, previousRaw);
    let staged = false;
    try {
      this.storage.setItem(this.tempKey, serialized);
      staged = true;
      this.storage.setItem(this.key, this.storage.getItem(this.tempKey) ?? serialized);
      this.storage.removeItem(this.tempKey);
      staged = false;
    } catch (error) {
      // A failed commit must not leave a stale temp snapshot that a later
      // recovery could mistake for the durable document.
      if (staged) {
        try {
          this.storage.removeItem(this.tempKey);
        } catch {
          // Preserve the original storage error for the caller.
        }
      }
      throw error;
    }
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
export const loadLayout = (
  store: LayoutStore,
  monitor: MonitorContext,
): Promise<LayoutPersistenceResult> => store.load(monitor);
export const saveLayout = (store: LayoutStore, document: LayoutDocumentV2): Promise<void> =>
  store.write(document);
export const resetLayout = (
  store: LayoutStore,
  monitor: MonitorContext,
): Promise<LayoutDocumentV2> => store.reset(monitor);

export async function resetSettingsAndLayout(
  settingsStore: SettingsStore,
  layoutStore: LayoutStore,
  monitor: MonitorContext,
): Promise<{ settings: SettingsDocument; layout: LayoutDocumentV2 }> {
  const settings = settingsStore.reset();
  const layout = await layoutStore.reset(monitor);
  return { settings, layout };
}
