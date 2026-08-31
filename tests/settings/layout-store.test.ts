import { describe, expect, it, vi } from "vitest";
import { createDefaultLayout, type MonitorContext } from "@phasmo/domain";
import {
  DEFAULT_SETTINGS,
  LAYOUT_BACKUP_KEY,
  LAYOUT_STORAGE_KEY,
  LAYOUT_TEMP_KEY,
  LayoutStore,
  MemorySettingsStorage,
  SETTINGS_BACKUP_KEY,
  SETTINGS_STORAGE_KEY,
  SettingsStore,
  resetSettingsAndLayout,
} from "@phasmo/settings";

const monitor: MonitorContext = {
  id: "DISPLAY\\PRIMARY",
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  dpi: 96,
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

class TraceStorage extends MemorySettingsStorage {
  readonly operations: string[] = [];

  override setItem(key: string, value: string): void {
    this.operations.push(`set:${key}`);
    super.setItem(key, value);
  }

  override removeItem(key: string): void {
    this.operations.push(`remove:${key}`);
    super.removeItem(key);
  }
}

class FailOnceStorage extends MemorySettingsStorage {
  private shouldFail = false;

  constructor(private readonly failingKey: string) {
    super();
  }

  failNextWrite(): void {
    this.shouldFail = true;
  }

  override setItem(key: string, value: string): void {
    if (key === this.failingKey && this.shouldFail) {
      this.shouldFail = false;
      throw new Error(`write denied for ${key}`);
    }
    super.setItem(key, value);
  }
}

describe("P1 panel layout persistence", () => {
  it("loads empty storage as safe defaults and round-trips a V2 document", async () => {
    const storage = new MemorySettingsStorage();
    const store = new LayoutStore({ storage });
    const empty = await store.load(monitor);
    expect(empty.reason).toBe("empty");
    expect(empty.document).toEqual(createDefaultLayout(monitor));

    const layout = createDefaultLayout(monitor);
    layout.panels.controls.visible = false;
    await store.write(layout);
    const restored = await new LayoutStore({ storage }).load(monitor);
    expect(restored.reason).toBe("valid");
    expect(restored.document.panels.controls.visible).toBe(false);
    expect(storage.getItem(LAYOUT_TEMP_KEY)).toBeNull();
  });

  it("writes atomically through temp then primary and coalesces debounced updates", async () => {
    vi.useFakeTimers();
    try {
      const storage = new TraceStorage();
      const store = new LayoutStore({ storage, debounceMs: 250 });
      const first = createDefaultLayout(monitor);
      const second = clone(first);
      second.panels.bpm.collapsed = true;
      store.scheduleWrite(first);
      store.scheduleWrite(second);
      expect(storage.getItem(LAYOUT_STORAGE_KEY)).toBeNull();
      await vi.advanceTimersByTimeAsync(250);
      expect(JSON.parse(storage.getItem(LAYOUT_STORAGE_KEY) ?? "null").panels.bpm.collapsed).toBe(
        true,
      );
      expect(storage.getItem(LAYOUT_TEMP_KEY)).toBeNull();
      expect(storage.operations).toEqual([
        `set:${LAYOUT_TEMP_KEY}`,
        `set:${LAYOUT_STORAGE_KEY}`,
        `remove:${LAYOUT_TEMP_KEY}`,
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cleans the staged snapshot and preserves the old primary on commit failure", async () => {
    const storage = new FailOnceStorage(LAYOUT_STORAGE_KEY);
    const original = createDefaultLayout(monitor);
    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(original));
    const replacement = clone(original);
    replacement.panels.controls.visible = false;
    storage.failNextWrite();

    await expect(new LayoutStore({ storage }).write(replacement)).rejects.toThrow(
      `write denied for ${LAYOUT_STORAGE_KEY}`,
    );
    expect(JSON.parse(storage.getItem(LAYOUT_STORAGE_KEY) ?? "null")).toEqual(original);
    expect(storage.getItem(LAYOUT_TEMP_KEY)).toBeNull();
  });

  it("backs up malformed and future documents before safe fallback", async () => {
    const malformed = new MemorySettingsStorage();
    malformed.setItem(
      LAYOUT_STORAGE_KEY,
      JSON.stringify({ schemaVersion: 2, panels: { evidence: { bounds: { width: 0 } } } }),
    );
    const malformedResult = await new LayoutStore({ storage: malformed }).load(monitor);
    expect(malformedResult.reason).toBe("corrupt");
    expect(malformedResult.recovered).toBe(true);
    expect(malformed.getItem(LAYOUT_BACKUP_KEY)).toContain('"schemaVersion":2');
    expect(JSON.parse(malformed.getItem(LAYOUT_STORAGE_KEY) ?? "null")).toEqual(
      createDefaultLayout(monitor),
    );

    const malformedJson = new MemorySettingsStorage();
    malformedJson.setItem(LAYOUT_STORAGE_KEY, "not-json");
    const malformedJsonResult = await new LayoutStore({ storage: malformedJson }).load(monitor);
    expect(malformedJsonResult.reason).toBe("corrupt");
    expect(malformedJson.getItem(LAYOUT_BACKUP_KEY)).toBe("not-json");

    const future = new MemorySettingsStorage();
    future.setItem(LAYOUT_STORAGE_KEY, JSON.stringify({ schemaVersion: 99, panels: {} }));
    const futureResult = await new LayoutStore({ storage: future }).load(monitor);
    expect(futureResult.reason).toBe("future-schema");
    expect(futureResult.recovered).toBe(true);
    expect(future.getItem(LAYOUT_BACKUP_KEY)).toContain('"schemaVersion":99');
  });

  it("migrates V1 compact position to controls and exposes safe shortcut repair metadata", async () => {
    const storage = new MemorySettingsStorage();
    const legacy = {
      schemaVersion: 1,
      settings: {
        overlay: { position: { x: -12.6, y: 44.2 }, clickThrough: true },
        hotkeys: { toggleInteraction: " ctrl+shift+i " },
      },
    };
    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(legacy));
    const result = await new LayoutStore({ storage }).load(monitor);
    expect(result.reason).toBe("migrated");
    expect(result.document.panels.controls.bounds.x).toBe(-13);
    expect(result.document.panels.controls.bounds.y).toBe(44);
    expect(result.clickThroughIgnored).toBe(true);
    expect(result.toggleEditModeShortcut).toBe("CTRL+SHIFT+P");
    expect(JSON.parse(storage.getItem(LAYOUT_STORAGE_KEY) ?? "null").panels).toBeDefined();
  });

  it("normalizes monitor changes and off-screen rectangles to current work-area defaults", async () => {
    const storage = new MemorySettingsStorage();
    const source = createDefaultLayout(monitor);
    source.panels.evidence.bounds = {
      ...source.panels.evidence.bounds,
      x: 100_000,
      y: 100_000,
    };
    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(source));
    const current: MonitorContext = {
      id: "DISPLAY\\SECONDARY",
      workArea: { x: -1600, y: -200, width: 1600, height: 1160 },
      dpi: 120,
    };
    const result = await new LayoutStore({ storage }).load(current);
    expect(result.reason).toBe("normalized");
    expect(result.document.monitor).toEqual(current);
    expect(result.document.panels.evidence.bounds).toEqual({
      x: -1570,
      y: -170,
      width: 1600,
      height: 1025,
    });
    expect(result.document.panels.evidence.bounds.width % 1).toBe(0);
  });

  it("resets layout and clears old backup without affecting unrelated settings", async () => {
    const storage = new MemorySettingsStorage();
    const layoutStore = new LayoutStore({ storage });
    await layoutStore.write(createDefaultLayout(monitor));
    const resetMonitor = { ...monitor, id: "DISPLAY\\SECONDARY" };
    const reset = await layoutStore.reset(resetMonitor);
    expect(reset).toEqual(createDefaultLayout(resetMonitor));
    expect(storage.getItem(LAYOUT_BACKUP_KEY)).toBeNull();
    expect(storage.getItem(LAYOUT_TEMP_KEY)).toBeNull();

    const settingsStore = new SettingsStore({ storage });
    const unrelated = {
      ...DEFAULT_SETTINGS,
      settings: { ...DEFAULT_SETTINGS.settings, locale: "es" as const },
    };
    settingsStore.save(unrelated);
    expect(settingsStore.load().settings.settings.locale).toBe("es");
    expect(storage.getItem(SETTINGS_STORAGE_KEY)).toContain('"locale":"es"');
    expect(storage.getItem(SETTINGS_BACKUP_KEY)).toBeNull();
  });

  it("provides an all-settings reset that includes the panel layout", async () => {
    const storage = new MemorySettingsStorage();
    const settingsStore = new SettingsStore({ storage });
    const layoutStore = new LayoutStore({ storage });
    const changed = createDefaultLayout(monitor);
    changed.panels["timer-hunt"].visible = false;
    await layoutStore.write(changed);
    settingsStore.save({
      ...DEFAULT_SETTINGS,
      settings: { ...DEFAULT_SETTINGS.settings, locale: "es" as const },
    });

    const result = await resetSettingsAndLayout(settingsStore, layoutStore, monitor);
    expect(result.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.layout).toEqual(createDefaultLayout(monitor));
    expect((await layoutStore.load(monitor)).document).toEqual(createDefaultLayout(monitor));
  });

  it("repairs the V1 rescue collision while preserving valid unrelated app settings", () => {
    const storage = new MemorySettingsStorage();
    const legacy = {
      ...DEFAULT_SETTINGS,
      settings: {
        ...DEFAULT_SETTINGS.settings,
        locale: "es" as const,
        hotkeys: { ...DEFAULT_SETTINGS.settings.hotkeys, toggleInteraction: "CTRL+SHIFT+I" },
      },
    };
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(legacy));
    const result = new SettingsStore({ storage }).load();
    expect(result.reason).toBe("migrated");
    expect(result.settings.settings.locale).toBe("es");
    expect(result.settings.settings.hotkeys.toggleInteraction).toBe("CTRL+SHIFT+P");
    expect(storage.getItem(SETTINGS_BACKUP_KEY)).toContain('"toggleInteraction":"CTRL+SHIFT+I"');
  });
});
