import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_SHORTCUTS,
  GlobalShortcutService,
  INTERACTION_RESCUE_EVENT,
  INTERACTION_RESCUE_SHORTCUT,
  migrateShortcutBindings,
  ShortcutNotRegisteredError,
  ShortcutValidationError,
  shortcutActions,
  type ShortcutBackend,
  type ShortcutBindingStore,
} from "../../apps/desktop/src/native/shortcuts";
import {
  createAltInteractionSubscription,
  createInteractionRescueSubscription,
  createPanelStateSubscription,
} from "../../apps/desktop/src/App";
import { PANEL_WINDOW_STATE_EVENT } from "../../apps/desktop/src/native/window";

function mockBackend() {
  const registrations = new Map<string, () => void | Promise<void>>();
  const backend: ShortcutBackend = {
    register: vi.fn(async (shortcut, handler) => {
      registrations.set(shortcut, handler);
    }),
    unregister: vi.fn(async (shortcut) => {
      registrations.delete(shortcut);
    }),
  };
  return { backend, registrations };
}

describe("global shortcut service seam", () => {
  it("defines a unique configurable action for every panel and control operation", () => {
    expect(shortcutActions).toHaveLength(19);
    expect(new Set(shortcutActions).size).toBe(shortcutActions.length);
    expect(new Set(Object.values(DEFAULT_SHORTCUTS)).size).toBe(shortcutActions.length);
    expect(shortcutActions).toContain("hide-evidence");
    expect(shortcutActions).toContain("toggle-hunt");
    expect(shortcutActions).toContain("reset-cooldown");
    expect(shortcutActions).toContain("start-bpm");
    expect(shortcutActions).toContain("stop-bpm");
  });

  it("keeps the native rescue binding scoped and discoverable", () => {
    expect(INTERACTION_RESCUE_SHORTCUT).toBe("CTRL+SHIFT+I");
    expect(INTERACTION_RESCUE_EVENT).toBe("overlay-interaction-rescue");
  });

  it("registers, dispatches, remaps, persists and restores defaults", async () => {
    const { backend, registrations } = mockBackend();
    const service = new GlobalShortcutService(backend);
    const handler = vi.fn();
    const replacement = vi.fn();

    await service.register("toggle-overlay", " ctrl+o ", handler);
    expect(service.getBindings()).toEqual([{ action: "toggle-overlay", shortcut: "CTRL+O" }]);
    await registrations.get("CTRL+O")?.();
    expect(handler).toHaveBeenCalledOnce();

    await service.register("toggle-overlay", "CTRL+O", replacement);
    expect(backend.register).toHaveBeenCalledOnce();
    await registrations.get("CTRL+O")?.();
    expect(replacement).toHaveBeenCalledOnce();

    await service.register("toggle-overlay", "ALT+O", replacement);
    expect(backend.register).toHaveBeenCalledTimes(2);
    expect(backend.unregister).toHaveBeenCalledWith("CTRL+O");
    expect(service.getBindings()).toEqual([{ action: "toggle-overlay", shortcut: "ALT+O" }]);

    const store: ShortcutBindingStore = {
      read: vi.fn(async () => ({ "toggle-overlay": "ALT+O" })),
      write: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
    };
    await service.persist(store);
    expect(store.write).toHaveBeenCalledWith({ "toggle-overlay": "ALT+O" });
    await service.restoreDefaults(store);
    expect(service.getBindings()).toEqual([]);
    expect(store.clear).toHaveBeenCalledOnce();
  });

  it("rejects conflicts before touching the backend and rejects invalid dispatches", async () => {
    const { backend } = mockBackend();
    const service = new GlobalShortcutService(backend);
    await service.register("toggle-overlay", "F8", vi.fn());

    await expect(service.register("toggle-interaction", " f8 ", vi.fn())).rejects.toMatchObject({
      code: "SHORTCUT_CONFLICT",
      existingAction: "toggle-overlay",
      requestedAction: "toggle-edit-mode",
    });
    expect(backend.register).toHaveBeenCalledOnce();
    await expect(service.dispatch("toggle-interaction")).rejects.toThrow(
      ShortcutNotRegisteredError,
    );
    await expect(service.register("start-incense", "  ", vi.fn())).rejects.toThrow(
      ShortcutValidationError,
    );
  });

  it("unregisters actions, tolerates missing actions and clears all bindings", async () => {
    const { backend } = mockBackend();
    const service = new GlobalShortcutService(backend);
    await service.unregister("reset-bpm");
    await service.register("toggle-overlay", "F8", vi.fn());
    await service.register("reset-bpm", "F9", vi.fn());
    await service.unregister("toggle-overlay");
    await service.unregister("toggle-overlay");
    await service.clear();

    expect(service.getBindings()).toEqual([]);
    expect(backend.unregister).toHaveBeenCalledTimes(2);
  });

  it("leaves the existing binding intact when native registration fails", async () => {
    const { backend } = mockBackend();
    const service = new GlobalShortcutService(backend);
    await service.register("toggle-overlay", "F8", vi.fn());
    vi.mocked(backend.register).mockRejectedValueOnce(new Error("native registration denied"));

    await expect(service.register("toggle-overlay", "F9", vi.fn())).rejects.toThrow(
      "native registration denied",
    );
    expect(service.getBindings()).toEqual([{ action: "toggle-overlay", shortcut: "F8" }]);
    expect(backend.unregister).not.toHaveBeenCalled();
  });

  it("reserves rescue and migrates the legacy interaction action", async () => {
    const { backend } = mockBackend();
    const service = new GlobalShortcutService(backend);

    await expect(
      service.register("toggle-edit-mode", INTERACTION_RESCUE_SHORTCUT, vi.fn()),
    ).rejects.toMatchObject({
      code: "SHORTCUT_RESERVED",
    });
    expect(backend.register).not.toHaveBeenCalled();

    expect(migrateShortcutBindings({ "toggle-interaction": " ctrl+shift+i " })).toEqual({
      bindings: { "toggle-edit-mode": "CTRL+SHIFT+P" },
      repairedReservedShortcut: true,
    });
  });

  it("repairs the legacy rescue key without stealing an existing replacement key", () => {
    expect(
      migrateShortcutBindings({
        "toggle-overlay": "CTRL+SHIFT+P",
        "toggle-interaction": "CTRL+SHIFT+I",
      }),
    ).toEqual({
      bindings: {
        "toggle-overlay": "CTRL+SHIFT+P",
        "toggle-edit-mode": "CTRL+ALT+SHIFT+1",
      },
      repairedReservedShortcut: true,
    });
  });

  it("registers the rescue event with the stable name and forwards the handler", async () => {
    const rescue = vi.fn();
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(async (event: string, handler: () => void) => {
      expect(event).toBe(INTERACTION_RESCUE_EVENT);
      handler();
      return unsubscribe;
    });

    await expect(createInteractionRescueSubscription(subscribe)(rescue)).resolves.toBe(
      unsubscribe,
    );
    expect(rescue).toHaveBeenCalledOnce();
  });

  it("forwards Alt interaction press state through the renderer event seam", async () => {
    const interaction = vi.fn();
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(async (event: string, handler: (pressed: boolean) => void) => {
      expect(event).toBe("overlay-alt-interaction");
      handler(true);
      handler(false);
      return unsubscribe;
    });

    await expect(createAltInteractionSubscription(subscribe)(interaction)).resolves.toBe(
      unsubscribe,
    );
    expect(interaction).toHaveBeenNthCalledWith(1, true);
    expect(interaction).toHaveBeenNthCalledWith(2, false);
  });

  it("surfaces rescue and state-listener delivery failures to the renderer", async () => {
    const failure = new Error("event bridge unavailable");
    const subscribe = vi.fn(async () => {
      throw failure;
    });

    await expect(createInteractionRescueSubscription(subscribe)(vi.fn())).rejects.toBe(failure);
    await expect(createPanelStateSubscription(subscribe)(vi.fn())).rejects.toBe(failure);
  });

  it("subscribes every renderer to the authoritative panel state event", async () => {
    const state = vi.fn();
    const subscribe = vi.fn(async (event: string, handler: (payload: unknown) => void) => {
      expect(event).toBe(PANEL_WINDOW_STATE_EVENT);
      handler({
        mode: "gameplay",
        layout: null,
        panels: {
          evidence: { bounds: { x: 24, y: 24, width: 280, height: 180 }, visible: true, collapsed: false, alwaysOnTop: true },
          "timer-hunt": { bounds: { x: 500, y: 24, width: 300, height: 240 }, visible: true, collapsed: false, alwaysOnTop: true },
          "timer-incense": { bounds: { x: 810, y: 24, width: 300, height: 240 }, visible: true, collapsed: false, alwaysOnTop: true },
          "timer-cooldown": { bounds: { x: 1120, y: 24, width: 300, height: 240 }, visible: true, collapsed: false, alwaysOnTop: true },
          bpm: { bounds: { x: 24, y: 836, width: 280, height: 180 }, visible: true, collapsed: false, alwaysOnTop: true },
          controls: { bounds: { x: 1576, y: 856, width: 320, height: 160 }, visible: true, collapsed: false, alwaysOnTop: true },
          maps: { bounds: { x: 896, y: 296, width: 1000, height: 720 }, visible: true, collapsed: false, alwaysOnTop: true },
        },
      });
      return () => undefined;
    });

    await createPanelStateSubscription(subscribe)(state);
    expect(state).toHaveBeenCalledWith(expect.objectContaining({ mode: "gameplay" }));
  });

  it("skips malformed and duplicate persisted bindings without partial restore failure", () => {
    expect(
      migrateShortcutBindings({
        "toggle-overlay": " ctrl+o ",
        "start-stop-hunt": "CTRL+O",
        "start-incense": "   ",
        "unknown-action": "F12",
        "reset-bpm": 42,
      }),
    ).toEqual({
      bindings: { "toggle-overlay": "CTRL+O" },
      repairedReservedShortcut: false,
    });
  });

  it("preserves all existing bindings when unregistering a native key fails", async () => {
    const { backend } = mockBackend();
    const service = new GlobalShortcutService(backend);
    await service.register("toggle-overlay", "F8", vi.fn());
    await service.register("reset-bpm", "F9", vi.fn());
    vi.mocked(backend.unregister).mockRejectedValueOnce(new Error("native release denied"));

    await expect(service.unregister("toggle-overlay")).rejects.toMatchObject({
      code: "SHORTCUT_REGISTRATION_FAILED",
      message: "Could not unregister toggle-overlay from F8: native release denied",
    });
    expect(service.getBindings()).toEqual([
      { action: "toggle-overlay", shortcut: "F8" },
      { action: "reset-bpm", shortcut: "F9" },
    ]);
    await expect(service.dispatch("toggle-overlay")).resolves.toBeUndefined();
  });
});
