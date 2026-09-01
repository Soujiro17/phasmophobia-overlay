import { describe, expect, it, vi } from "vitest";

import { createDefaultLayout, type MonitorContext, type PhysicalRect } from "@phasmo/domain";
import {
  panelWindowCommands,
  PanelWindowController,
  TauriPanelLayoutStore,
  TauriPanelWindowAdapter,
  WindowAdapterError,
  type PanelWindowState,
  type Invoke,
  type PanelWindowAdapter,
} from "../../apps/desktop/src/native/window";

const monitor: MonitorContext = {
  id: "DISPLAY\\PRIMARY",
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  dpi: 96,
};
const rect: PhysicalRect = { x: 24, y: 24, width: 1400, height: 820 };

const mockPanelAdapter = () => {
  const calls: string[] = [];
  const adapter: PanelWindowAdapter = {
    create: vi.fn(async (id) => void calls.push(`create:${id}`)),
    show: vi.fn(async (id) => void calls.push(`show:${id}`)),
    hide: vi.fn(async (id) => void calls.push(`hide:${id}`)),
    destroy: vi.fn(async (id) => void calls.push(`destroy:${id}`)),
    setBounds: vi.fn(async (id) => void calls.push(`bounds:${id}`)),
    setInteractive: vi.fn(async (id, value) => void calls.push(`interactive:${id}:${value}`)),
    setAlwaysOnTop: vi.fn(async (id, value) => void calls.push(`top:${id}:${value}`)),
    focus: vi.fn(async (id) => void calls.push(`focus:${id}`)),
    startDragging: vi.fn(async (id) => void calls.push(`drag:${id}`)),
    getMonitors: vi.fn(async () => [monitor]),
  };
  return { adapter, calls };
};

describe("multi-panel native window seam", () => {
  it("maps every lifecycle operation to stable panel-qualified commands", async () => {
    const calls: Array<{ command: string; args?: Readonly<Record<string, unknown>> }> = [];
    const invoke: Invoke = async <T>(command: string, args?: Readonly<Record<string, unknown>>) => {
      calls.push(args === undefined ? { command } : { command, args });
      if (command === panelWindowCommands.getMonitors) return [monitor] as T;
      return undefined as T;
    };
    const adapter = new TauriPanelWindowAdapter(invoke);
    const store = new TauriPanelLayoutStore(invoke);

    await adapter.create("evidence", rect);
    await adapter.show("evidence");
    await adapter.hide("evidence");
    await adapter.destroy("evidence");
    await adapter.setBounds("evidence", rect);
    await adapter.setInteractive("evidence", true);
    await adapter.setAlwaysOnTop("evidence", true);
    await adapter.focus("evidence");
    await adapter.startDragging("evidence");
    await adapter.getMonitors();
    await store.read();
    await store.write(createDefaultLayout(monitor));
    await store.clear();

    expect(calls.map(({ command }) => command)).toEqual([
      panelWindowCommands.create,
      panelWindowCommands.show,
      panelWindowCommands.hide,
      panelWindowCommands.destroy,
      panelWindowCommands.setBounds,
      panelWindowCommands.setInteractive,
      panelWindowCommands.setAlwaysOnTop,
      panelWindowCommands.focus,
      panelWindowCommands.startDragging,
      panelWindowCommands.getMonitors,
      panelWindowCommands.layoutRead,
      panelWindowCommands.layoutWrite,
      panelWindowCommands.layoutReset,
    ]);
    expect(calls[0]?.args).toEqual({ id: "evidence", ...rect });
    expect(calls[5]?.args).toEqual({ id: "evidence", interactive: true });
    expect(() => adapter.setBounds("evidence", { ...rect, x: Number.NaN })).toThrow(
      WindowAdapterError,
    );
  });

  it("initializes stable panel labels and applies lifecycle to all seven panels", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    const document = createDefaultLayout(monitor);
    document.panels.bpm.visible = false;

    await controller.initialize(document);

    expect(calls.slice(0, 7)).toEqual([
      "create:evidence",
      "create:timer-hunt",
      "create:timer-incense",
      "create:timer-cooldown",
      "create:bpm",
      "create:controls",
      "create:maps",
    ]);
    expect(calls[7]).toBe("top:evidence:true");
    expect(calls.filter((call) => call.startsWith("create:")).map((call) => call.slice(7))).toEqual(
      ["evidence", "timer-hunt", "timer-incense", "timer-cooldown", "bpm", "controls", "maps"],
    );
    expect(calls).toContain("show:evidence");
    expect(calls).toContain("show:timer-hunt");
    expect(calls).toContain("show:controls");
    expect(calls).toContain("hide:bpm");
    expect(controller.getMode()).toBe("edit");
    expect(controller.getLayout()?.panels.bpm.visible).toBe(false);
  });

  it("keeps startup state unpublished when a panel cannot be created", async () => {
    const { adapter, calls } = mockPanelAdapter();
    vi.mocked(adapter.create).mockImplementationOnce(async (id) => {
      calls.push(`create:${id}`);
    });
    vi.mocked(adapter.create).mockImplementationOnce(async (id) => {
      calls.push(`create:${id}`);
      throw new Error("window creation denied");
    });
    const controller = new PanelWindowController(adapter);

    await expect(controller.initialize(createDefaultLayout(monitor))).rejects.toMatchObject({
      message: "Initializing panel windows failed: window creation denied",
    });
    expect(calls).toEqual(["create:evidence", "create:timer-hunt"]);
    expect(controller.getLayout()).toBeNull();
    expect(controller.getRecoveryState().mode).toBe("edit");
  });

  it("fans interaction and bounds only to visible panels and preserves state on failure", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    const document = createDefaultLayout(monitor);
    document.panels.bpm.visible = false;
    await controller.initialize(document);
    calls.length = 0;

    await controller.setMode("gameplay");
    expect(calls).toEqual([
      "interactive:evidence:false",
      "interactive:timer-hunt:false",
      "interactive:timer-incense:false",
      "interactive:timer-cooldown:false",
      "interactive:controls:false",
      "interactive:maps:false",
    ]);
    expect(await controller.focusPanel("bpm")).toBe(false);
    expect(await controller.startPanelDragging("bpm")).toBe(false);

    const previous = controller.getLayout()?.panels.evidence.bounds;
    vi.mocked(adapter.setBounds).mockRejectedValueOnce(new Error("permission denied"));
    await expect(controller.setPanelBounds("evidence", { ...rect, x: 100 })).rejects.toMatchObject({
      code: "WINDOW_ADAPTER_ERROR",
      message: "Moving evidence panel failed: permission denied",
    });
    expect(controller.getLayout()?.panels.evidence.bounds).toEqual(previous);
    expect(controller.getRecoveryState().error?.message).toBe(
      "Moving evidence panel failed: permission denied",
    );
  });

  it("does not claim gameplay mode when native hit-testing fails partway through", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));
    vi.mocked(adapter.setInteractive)
      .mockImplementationOnce(async (id) => void calls.push(`interactive:${id}:false`))
      .mockRejectedValueOnce(new Error("window unavailable"));

    await expect(controller.setMode("gameplay")).rejects.toMatchObject({
      code: "WINDOW_ADAPTER_ERROR",
      message: "Entering gameplay mode failed: window unavailable",
    });
    expect(controller.getMode()).toBe("edit");
    expect(controller.getRecoveryState().error?.message).toBe(
      "Entering gameplay mode failed: window unavailable",
    );
    expect(calls.slice(-2)).toEqual(["interactive:evidence:false", "interactive:evidence:true"]);
  });

  it("rolls back native interaction when rescue fails partway through", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));
    await controller.setMode("gameplay");
    calls.length = 0;
    vi.mocked(adapter.setInteractive)
      .mockImplementationOnce(async (id) => void calls.push(`interactive:${id}:true`))
      .mockRejectedValueOnce(new Error("window unavailable"));

    await expect(controller.rescueInteraction()).rejects.toMatchObject({
      message: "Restoring panel interaction failed: window unavailable",
    });
    expect(controller.getMode()).toBe("gameplay");
    expect(calls.slice(0, 2)).toEqual(["interactive:evidence:true", "interactive:evidence:false"]);
  });

  it("keeps collapsed and hidden panels out of recovery focus while preserving rescue", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));

    await controller.setPanelCollapsed("evidence", true);
    expect(controller.getLayout()?.panels.evidence.collapsed).toBe(true);
    await controller.hidePanel("controls");
    expect(controller.getLayout()?.panels.controls.visible).toBe(false);

    calls.length = 0;
    const rescued = await controller.rescueInteraction();
    expect(rescued).toBe("evidence");
    expect(calls).toEqual([
      "interactive:evidence:true",
      "interactive:timer-hunt:true",
      "interactive:timer-incense:true",
      "interactive:timer-cooldown:true",
      "interactive:bpm:true",
      "interactive:maps:true",
      "focus:evidence",
    ]);
    expect(await controller.focusPanel("controls")).toBe(false);
    expect(await controller.startPanelDragging("controls")).toBe(false);
  });

  it("resizes native bounds for collapse and restores the expanded rectangle", async () => {
    const { adapter } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    const document = createDefaultLayout(monitor);
    await controller.initialize(document);

    await controller.setPanelCollapsed("evidence", true);
    expect(adapter.setBounds).toHaveBeenLastCalledWith("evidence", {
      x: 24,
      y: 24,
      width: 1400,
      height: 64,
    });
    expect(controller.getLayout()?.panels.evidence).toMatchObject({
      collapsed: true,
      bounds: { x: 24, y: 24, width: 1400, height: 64 },
      expandedBounds: { x: 24, y: 24, width: 1400, height: 820 },
    });

    await controller.setPanelCollapsed("evidence", false);
    expect(adapter.setBounds).toHaveBeenLastCalledWith("evidence", rect);
    expect(controller.getLayout()?.panels.evidence.collapsed).toBe(false);
    expect(controller.getLayout()?.panels.evidence.bounds).toEqual(rect);
  });

  it("re-applies gameplay click-through when a hidden panel is shown", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    const document = createDefaultLayout(monitor);
    await controller.initialize(document);
    await controller.setMode("gameplay");
    await controller.hidePanel("bpm");

    calls.length = 0;
    await controller.showPanel("bpm");
    expect(calls).toEqual(["show:bpm", "top:bpm:true", "interactive:bpm:false"]);
  });

  it("rolls back a newly shown panel when native configuration fails", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    const document = createDefaultLayout(monitor);
    document.panels.bpm.visible = false;
    await controller.initialize(document);
    calls.length = 0;
    vi.mocked(adapter.setInteractive).mockRejectedValueOnce(new Error("click-through denied"));

    await expect(controller.showPanel("bpm")).rejects.toMatchObject({
      message: "Showing bpm panel failed: click-through denied",
    });
    expect(calls).toEqual(["show:bpm", "top:bpm:true", "hide:bpm"]);
    expect(controller.getLayout()?.panels.bpm.visible).toBe(false);
  });

  it("rolls back earlier panels when a z-order fan-out fails", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));
    calls.length = 0;
    vi.mocked(adapter.setAlwaysOnTop).mockImplementationOnce(async (id, value) => {
      calls.push(`top:${id}:${value}`);
    });
    vi.mocked(adapter.setAlwaysOnTop).mockImplementationOnce(async (id, value) => {
      calls.push(`top:${id}:${value}`);
      throw new Error("z-order denied");
    });

    await expect(controller.setAlwaysOnTop(false)).rejects.toMatchObject({
      message: "Changing panel z-order failed: z-order denied",
    });
    expect(calls).toEqual(["top:evidence:false", "top:timer-hunt:false", "top:evidence:true"]);
  });

  it("applies z-order to every visible panel and skips hidden panels", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    const document = createDefaultLayout(monitor);
    document.panels.bpm.visible = false;
    await controller.initialize(document);
    calls.length = 0;

    await controller.setAlwaysOnTop(false);

    expect(calls).toEqual([
      "top:evidence:false",
      "top:timer-hunt:false",
      "top:timer-incense:false",
      "top:timer-cooldown:false",
      "top:controls:false",
      "top:maps:false",
    ]);
  });

  it("converges independent renderer controllers from the authoritative final state", async () => {
    const subscriptions = new Set<(state: PanelWindowState) => void>();
    const subscribeState = async (handler: (state: PanelWindowState) => void) => {
      subscriptions.add(handler);
      return () => subscriptions.delete(handler);
    };
    const first = new PanelWindowController(mockPanelAdapter().adapter, undefined, subscribeState);
    const second = new PanelWindowController(mockPanelAdapter().adapter, undefined, subscribeState);
    const document = createDefaultLayout(monitor);
    await first.initialize(document);
    await second.initialize(document);
    await first.subscribeState((state) => first.applyState(state));
    await second.subscribeState((state) => second.applyState(state));

    const finalDocument = createDefaultLayout(monitor);
    finalDocument.panels.evidence.bounds = { ...rect, x: 640, y: 720 };
    const state: PanelWindowState = {
      mode: "edit",
      layout: finalDocument,
      panels: {
        evidence: {
          bounds: finalDocument.panels.evidence.bounds,
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        "timer-hunt": {
          bounds: finalDocument.panels["timer-hunt"].bounds,
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        "timer-incense": {
          bounds: finalDocument.panels["timer-incense"].bounds,
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        "timer-cooldown": {
          bounds: finalDocument.panels["timer-cooldown"].bounds,
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        bpm: {
          bounds: finalDocument.panels.bpm.bounds,
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        controls: {
          bounds: finalDocument.panels.controls.bounds,
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        maps: {
          bounds: finalDocument.panels.maps.bounds,
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
      },
    };
    for (const listener of subscriptions) listener(state);

    expect(second.getLayout()?.panels.evidence.bounds).toEqual({ ...rect, x: 640, y: 720 });
    expect(second.getMode()).toBe("edit");
  });

  it("rejects non-boolean visibility without mutating native state", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));
    calls.length = 0;

    await expect(
      controller.setPanelVisible("evidence", "yes" as unknown as boolean),
    ).rejects.toMatchObject({
      code: "WINDOW_ADAPTER_ERROR",
      message: "Panel visibility state must be boolean",
    });
    expect(calls).toEqual([]);
    expect(controller.getLayout()?.panels.evidence.visible).toBe(true);
  });

  it("uses the moved rectangle when moving and collapsing in one operation", async () => {
    const { adapter } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));

    await controller.setPanelCollapsed("evidence", true, {
      x: 100,
      y: 200,
      width: 300,
      height: 350,
    });

    expect(adapter.setBounds).toHaveBeenNthCalledWith(1, "evidence", {
      x: 100,
      y: 200,
      width: 300,
      height: 350,
    });
    expect(adapter.setBounds).toHaveBeenNthCalledWith(2, "evidence", {
      x: 100,
      y: 200,
      width: 300,
      height: 64,
    });
    expect(controller.getLayout()?.panels.evidence).toMatchObject({
      collapsed: true,
      bounds: { x: 100, y: 200, width: 300, height: 64 },
      expandedBounds: { x: 100, y: 200, width: 300, height: 350 },
    });
  });

  it("rolls back a moved rectangle when the collapse resize fails", async () => {
    const { adapter } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));

    vi.mocked(adapter.setBounds)
      .mockImplementationOnce(async () => undefined)
      .mockRejectedValueOnce(new Error("collapse resize denied"));

    await expect(
      controller.setPanelCollapsed("evidence", true, {
        x: 100,
        y: 200,
        width: 300,
        height: 350,
      }),
    ).rejects.toMatchObject({
      code: "WINDOW_ADAPTER_ERROR",
      message: "Collapsing evidence panel failed: collapse resize denied",
    });
    expect(adapter.setBounds).toHaveBeenNthCalledWith(3, "evidence", rect);
    expect(controller.getLayout()?.panels.evidence).toMatchObject({
      collapsed: false,
      bounds: rect,
    });
  });

  it("rolls back earlier hidden panels when global toggle fan-out fails", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));
    calls.length = 0;
    vi.mocked(adapter.hide)
      .mockImplementationOnce(async (id) => void calls.push(`hide:${id}`))
      .mockRejectedValueOnce(new Error("window unavailable"));

    await expect(controller.toggleOverlay()).rejects.toMatchObject({
      code: "WINDOW_ADAPTER_ERROR",
      message: "Hiding timer-hunt panel failed: window unavailable",
    });
    expect(calls).toEqual([
      "hide:evidence",
      "show:evidence",
      "top:evidence:true",
      "interactive:evidence:true",
    ]);
    expect(controller.getLayout()?.panels.evidence.visible).toBe(true);
    expect(controller.getLayout()?.panels["timer-hunt"].visible).toBe(true);
    expect(controller.getLayout()?.panels["timer-incense"].visible).toBe(true);
    expect(controller.getLayout()?.panels["timer-cooldown"].visible).toBe(true);
    expect(controller.getLayout()?.panels.bpm.visible).toBe(true);
    expect(controller.getLayout()?.panels.controls.visible).toBe(true);
  });
});
