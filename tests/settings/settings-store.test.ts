import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  MemorySettingsStorage,
  SETTINGS_BACKUP_KEY,
  SETTINGS_STORAGE_KEY,
  SettingsStore,
  validateHotkeySettings,
  migrateSettings,
  settingsDocumentSchema,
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

  it("isolates cached reads and preserves document metadata through the AppSettings overload", () => {
    const storage = new MemorySettingsStorage();
    const store = new SettingsStore({ storage });
    const document = {
      ...DEFAULT_SETTINGS,
      accessibility: { reducedMotion: true, highContrast: true },
    };
    store.save(document);

    const nextSettings = { ...document.settings, locale: "es" as const };
    const saved = store.save(nextSettings);
    expect(saved.settings).toEqual(nextSettings);
    expect(saved.accessibility).toEqual(document.accessibility);

    const returned = store.load().settings;
    returned.settings.locale = "en";
    returned.accessibility.highContrast = false;
    expect(store.load().settings.settings.locale).toBe("es");
    expect(store.load().settings.accessibility.highContrast).toBe(true);
  });

  it("clears both persisted and cached state before returning empty defaults", () => {
    const storage = new MemorySettingsStorage();
    const store = new SettingsStore({ storage });
    store.save(DEFAULT_SETTINGS);
    expect(store.load().reason).toBe("valid");

    store.clear();

    expect(storage.getItem(SETTINGS_STORAGE_KEY)).toBeNull();
    expect(store.load().reason).toBe("empty");
    expect(store.load().settings).toEqual(DEFAULT_SETTINGS);
  });

  it("rejects unknown keys at every persisted document boundary", () => {
    const invalidDocuments: unknown[] = [
      { ...DEFAULT_SETTINGS, unexpected: true },
      {
        ...DEFAULT_SETTINGS,
        settings: {
          ...DEFAULT_SETTINGS.settings,
          overlay: { ...DEFAULT_SETTINGS.settings.overlay, unexpected: true },
        },
      },
      {
        ...DEFAULT_SETTINGS,
        accessibility: { ...DEFAULT_SETTINGS.accessibility, unexpected: true },
      },
    ];

    for (const invalid of invalidDocuments) {
      expect(settingsDocumentSchema.safeParse(invalid).success).toBe(false);
      expect(migrateSettings(invalid).settings).toEqual(DEFAULT_SETTINGS);
    }
  });

  it("migrates the reserved rescue shortcut without stealing another valid binding", () => {
    const migrated = migrateSettings({
      ...DEFAULT_SETTINGS,
      settings: {
        ...DEFAULT_SETTINGS.settings,
        hotkeys: {
          ...DEFAULT_SETTINGS.settings.hotkeys,
          toggleInteraction: "ctrl+shift+i",
          toggleHunt: "CTRL+SHIFT+P",
        },
      },
    });
    expect(migrated.settings.settings.hotkeys.toggleHunt).toBe("CTRL+SHIFT+P");
    expect(migrated.settings.settings.hotkeys.toggleInteraction).not.toBe("CTRL+SHIFT+I");
    expect(migrated.settings.settings.hotkeys.toggleInteraction).not.toBe("CTRL+SHIFT+P");
  });

  it("migrates separate legacy timer bindings into toggle and reset bindings", () => {
    const migrated = migrateSettings({
      ...DEFAULT_SETTINGS,
      settings: {
        ...DEFAULT_SETTINGS.settings,
        hotkeys: {
          ...DEFAULT_SETTINGS.settings.hotkeys,
          toggleHunt: undefined,
          toggleIncense: undefined,
          toggleCooldown: undefined,
          startHunt: "ALT+F6",
          stopHunt: "SHIFT+F6",
          startIncense: "ALT+F7",
          stopIncense: "SHIFT+F7",
          startCooldown: "ALT+F8",
          stopCooldown: "SHIFT+F8",
        },
      },
    });

    expect(migrated.settings.settings.hotkeys).toMatchObject({
      toggleHunt: "ALT+F6",
      resetHunt: "CTRL+F6",
      toggleIncense: "ALT+F7",
      resetIncense: "CTRL+F7",
      toggleCooldown: "ALT+F8",
      resetCooldown: "CTRL+F8",
    });
  });

  it("reports duplicate and reserved bindings without mutating the candidate", () => {
    const candidate = { ...DEFAULT_SETTINGS.settings.hotkeys, bpmTap: "F6" };
    const result = validateHotkeySettings(candidate);
    expect(result.valid).toBe(false);
    expect(result.conflicts).toContain("bpmTap");
    expect(candidate.bpmTap).toBe("F6");
    expect(validateHotkeySettings({ ...candidate, bpmTap: "CTRL+SHIFT+I" }).reserved).toContain(
      "bpmTap",
    );
  });
});
