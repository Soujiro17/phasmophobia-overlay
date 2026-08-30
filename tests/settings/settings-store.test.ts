import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  MemorySettingsStorage,
  SETTINGS_BACKUP_KEY,
  SETTINGS_STORAGE_KEY,
  SettingsStore,
  migrateSettings,
} from "@phasmo/settings";

describe("S10 versioned settings store", () => {
  it("provides deterministic safe defaults", () => {
    const store = new SettingsStore({ storage: new MemorySettingsStorage() });
    expect(store.load().settings).toEqual(DEFAULT_SETTINGS);
    expect(store.load().reason).toBe("valid");
  });

  it("saves and loads the complete typed document", () => {
    const storage = new MemorySettingsStorage();
    const store = new SettingsStore({ storage });
    const next = {
      ...DEFAULT_SETTINGS,
      settings: {
        ...DEFAULT_SETTINGS.settings,
        locale: "es" as const,
        overlay: { ...DEFAULT_SETTINGS.settings.overlay, opacity: 0.75 },
      },
    };
    store.save(next);
    const reloaded = new SettingsStore({ storage }).load();
    expect(reloaded.settings).toEqual(next);
    expect(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY) ?? "null")).toEqual(next);
  });

  it("backs up and migrates an older partial schema", () => {
    const storage = new MemorySettingsStorage();
    storage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ schemaVersion: 0, locale: "es", theme: "light" }),
    );
    const result = new SettingsStore({ storage }).load();
    expect(result.reason).toBe("migrated");
    expect(result.settings.settings.locale).toBe("es");
    expect(result.settings.settings.theme).toBe("light");
    expect(storage.getItem(SETTINGS_BACKUP_KEY)).toContain('"schemaVersion":0');
  });

  it("recovers from malformed/corrupt and future schemas", () => {
    const malformed = new MemorySettingsStorage();
    malformed.setItem(SETTINGS_STORAGE_KEY, "not-json");
    expect(new SettingsStore({ storage: malformed }).load().reason).toBe("corrupt");

    const future = migrateSettings({ schemaVersion: 99, settings: {} });
    expect(future.reason).toBe("future-schema");
    expect(future.settings).toEqual(DEFAULT_SETTINGS);
  });

  it("resets preferences atomically to defaults", () => {
    const storage = new MemorySettingsStorage();
    const store = new SettingsStore({ storage });
    store.save({
      ...DEFAULT_SETTINGS,
      settings: { ...DEFAULT_SETTINGS.settings, locale: "es" },
    });
    expect(store.reset()).toEqual(DEFAULT_SETTINGS);
    expect(storage.getItem(SETTINGS_STORAGE_KEY)).toEqual(JSON.stringify(DEFAULT_SETTINGS));
    expect(storage.getItem(`${SETTINGS_STORAGE_KEY}.tmp`)).toBeNull();
  });
});
