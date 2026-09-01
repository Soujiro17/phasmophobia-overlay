import { describe, expect, it, vi } from "vitest";

import { createDefaultLayout, type MonitorContext, type PhysicalRect } from "@phasmo/domain";
import {
  panelWindowCommands,
  PanelWindowController,
  TauriPanelLayoutStore,
  TauriPanelWindowAdapter,
  WindowAdapterError,
  type Invoke,
  type PanelWindowAdapter,
} from "../../apps/desktop/src/native/window";

const rect: PhysicalRect = { x: 24, y: 24, width: 1600, height: 820 };
const monitor: MonitorContext = {
  id: "DISPLAY\\PRIMARY",
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  dpi: 96,
};

describe("panel window IPC adapter", () => {
  it("uses only panel-qualified commands and validates physical bounds", async () => {
    const invokeMock = vi.fn((..._args: [string, Readonly<Record<string, unknown>>?]) =>
      Promise.resolve(undefined),
    );
    const invoke = invokeMock as unknown as Invoke;
    const adapter = new TauriPanelWindowAdapter(invoke);

    await adapter.create("evidence", rect);
    await adapter.show("evidence");
    await adapter.hide("evidence");
    await adapter.destroy("evidence");
    await adapter.setBounds("evidence", rect);
    await adapter.setInteractive("evidence", true);
    await adapter.setMode("gameplay");
    await adapter.toggleOverlay();
    await adapter.setCollapsed("evidence", true, { x: 24, y: 24, width: 320, height: 64 }, rect);
    await adapter.setAlwaysOnTop("evidence", true);
    await adapter.focus("evidence");
    await adapter.startDragging("evidence");

    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      panelWindowCommands.create,
      panelWindowCommands.show,
      panelWindowCommands.hide,
      panelWindowCommands.destroy,
      panelWindowCommands.setBounds,
      panelWindowCommands.setInteractive,
      panelWindowCommands.setMode,
      panelWindowCommands.toggleOverlay,
      panelWindowCommands.setCollapsed,
      panelWindowCommands.setAlwaysOnTop,
      panelWindowCommands.focus,
      panelWindowCommands.startDragging,
    ]);
    expect(invokeMock.mock.calls[0]?.[1]).toEqual({ id: "evidence", ...rect });
    expect(invokeMock.mock.calls[5]?.[1]).toEqual({ id: "evidence", interactive: true });
    expect(invokeMock.mock.calls[6]?.[1]).toEqual({ mode: "gameplay" });
    expect(invokeMock.mock.calls[7]?.[1]).toBeUndefined();
    expect(invokeMock.mock.calls[8]?.[1]).toEqual({
      id: "evidence",
      collapsed: true,
      x: 24,
      y: 24,
      width: 320,
      height: 64,
      expandedX: 24,
      expandedY: 24,
      expandedWidth: 1600,
      expandedHeight: 820,
    });

    expect(() => adapter.setBounds("evidence", { ...rect, x: Number.NaN })).toThrow(
      WindowAdapterError,
    );
    for (const invalid of [
      { ...rect, x: 0.5 },
      { ...rect, y: Number.POSITIVE_INFINITY },
      { ...rect, width: 0 },
      { ...rect, height: -1 },
      { ...rect, width: 10_000_001 },
      { ...rect, x: 10_000_000 },
    ]) {
      expect(() => adapter.setBounds("evidence", invalid)).toThrow(WindowAdapterError);
    }
    expect(() => adapter.create("unknown" as never, rect)).toThrow(WindowAdapterError);
    expect(() => adapter.setInteractive("evidence", "yes" as never)).toThrow(WindowAdapterError);
    expect(() => adapter.setAlwaysOnTop("evidence", "yes" as never)).toThrow(WindowAdapterError);
    expect(invokeMock).toHaveBeenCalledTimes(12);
  });

  it("parses monitor and layout JSON while preserving native errors", async () => {
    const document = createDefaultLayout(monitor);
    const invokeMock = vi.fn(async (command: string, _args?: Readonly<Record<string, unknown>>) => {
      if (command === panelWindowCommands.getMonitors) return JSON.stringify([monitor]);
      if (command === panelWindowCommands.layoutRead) return JSON.stringify(document);
      return undefined;
    });
    const invoke = invokeMock as unknown as Invoke;
    const adapter = new TauriPanelWindowAdapter(invoke);
    const store = new TauriPanelLayoutStore(invoke);

    await expect(adapter.getMonitors()).resolves.toEqual([monitor]);
    await expect(store.read()).resolves.toEqual(document);
    await store.write(document);
    await store.clear();
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      panelWindowCommands.getMonitors,
      panelWindowCommands.layoutRead,
      panelWindowCommands.layoutWrite,
      panelWindowCommands.layoutReset,
    ]);
    expect(invokeMock.mock.calls[2]?.[1]).toEqual({ document });

    const failing = new TauriPanelWindowAdapter(
      vi.fn(async () => {
        throw new Error("native unavailable");
      }) as unknown as Invoke,
    );
    await expect(failing.show("controls")).rejects.toMatchObject({
      code: "WINDOW_ADAPTER_ERROR",
      message: "Showing controls panel failed: native unavailable",
    });
  });

  it("repairs corrupt and future native layouts before they reach panel windows", async () => {
    const writes: unknown[] = [];
    const invoke = vi.fn(async (command: string, args?: unknown) => {
      if (command === panelWindowCommands.layoutRead)
        return JSON.stringify({ schemaVersion: 99, panels: {} });
      if (command === panelWindowCommands.layoutWrite) writes.push(args);
      return undefined;
    }) as unknown as Invoke;
    const store = new TauriPanelLayoutStore(invoke);

    const result = await store.load(monitor);

    expect(result.reason).toBe("future-schema");
    expect(result.recovered).toBe(true);
    expect(result.document).toEqual(createDefaultLayout(monitor));
    expect(writes).toEqual([{ document: createDefaultLayout(monitor) }]);
  });

  it("rejects malformed native monitor payloads instead of applying unchecked geometry", async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === panelWindowCommands.getMonitors) return [{ id: "bad", workArea: null }];
      return undefined;
    }) as unknown as Invoke;
    const adapter = new TauriPanelWindowAdapter(invoke);

    await expect(adapter.getMonitors()).rejects.toMatchObject({
      code: "WINDOW_ADAPTER_ERROR",
      message: "Native monitor response is invalid",
    });
  });
});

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

describe("panel window controller", () => {
  it("starts interactive, fans mode changes to visible panels, and rescues focus", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    const document = createDefaultLayout(monitor);
    document.panels.bpm.visible = false;

    await controller.initialize(document);
    expect(controller.getMode()).toBe("edit");
    expect(calls.filter((call) => call.startsWith("interactive:"))).toEqual([
      "interactive:evidence:true",
      "interactive:timer-hunt:true",
      "interactive:timer-incense:true",
      "interactive:timer-cooldown:true",
      "interactive:bpm:true",
      "interactive:controls:true",
      "interactive:maps:true",
    ]);

    calls.length = 0;
    await controller.setMode("gameplay");
    expect(calls).toEqual([
      "interactive:evidence:false",
      "interactive:timer-hunt:false",
      "interactive:timer-incense:false",
      "interactive:timer-cooldown:false",
      "interactive:controls:true",
      "interactive:maps:false",
    ]);
    expect(controller.getMode()).toBe("gameplay");
    expect(await controller.focusPanel("evidence")).toBe(false);
    expect(await controller.startPanelDragging("evidence")).toBe(false);

    await controller.hidePanel("controls");
    calls.length = 0;
    const focused = await controller.rescueInteraction();
    expect(focused).toBe("evidence");
    expect(calls).toEqual([
      "interactive:evidence:true",
      "interactive:timer-hunt:true",
      "interactive:timer-incense:true",
      "interactive:timer-cooldown:true",
      "interactive:maps:true",
      "focus:evidence",
    ]);
    expect(controller.getMode()).toBe("edit");
  });

  it("keeps state unchanged and exposes recovery state when a native call fails", async () => {
    const { adapter } = mockPanelAdapter();
    vi.mocked(adapter.setBounds).mockRejectedValueOnce(new Error("permission denied"));
    const controller = new PanelWindowController(adapter);
    const document = createDefaultLayout(monitor);
    await controller.initialize(document);
    const previous = controller.getLayout()?.panels.evidence.bounds;

    await expect(controller.setPanelBounds("evidence", { ...rect, x: 100 })).rejects.toMatchObject({
      code: "WINDOW_ADAPTER_ERROR",
      message: "Moving evidence panel failed: permission denied",
    });
    expect(controller.getLayout()?.panels.evidence.bounds).toEqual(previous);
    expect(controller.getRecoveryState().error?.message).toBe(
      "Moving evidence panel failed: permission denied",
    );
  });

  it("bridges constrained vertical resize through its dedicated command", async () => {
    const invokeMock = vi.fn(async () => undefined);
    const adapter = new TauriPanelWindowAdapter(invokeMock as unknown as Invoke);
    await adapter.setVerticalBounds("timer-hunt", { x: 100, y: 20, width: 300, height: 192 });
    expect(invokeMock).toHaveBeenCalledWith(panelWindowCommands.resizeVertical, {
      id: "timer-hunt",
      x: 100,
      y: 20,
      width: 300,
      height: 192,
    });
  });

  it("bridges two-axis resize through its dedicated command", async () => {
    const resized = { x: 100, y: 20, width: 640, height: 480 };
    const invokeMock = vi.fn(async () => resized);
    const adapter = new TauriPanelWindowAdapter(invokeMock as unknown as Invoke);
    await expect(adapter.setResizeBounds("maps", resized)).resolves.toEqual(resized);
    expect(invokeMock).toHaveBeenCalledWith(panelWindowCommands.resize, {
      id: "maps",
      x: 100,
      y: 20,
      width: 640,
      height: 480,
    });
  });

  it("uses the native two-axis resize result without a second layout write", async () => {
    const { adapter } = mockPanelAdapter();
    const setResizeBounds = vi.fn(async (_id: string, bounds: PhysicalRect) => bounds);
    adapter.setResizeBounds = setResizeBounds;
    const store = {
      write: vi.fn(async () => undefined),
    } as unknown as TauriPanelLayoutStore;
    const controller = new PanelWindowController(adapter, store);
    await controller.initialize(createDefaultLayout(monitor));

    const next = await controller.resizePanel("maps", 640, 480);

    expect(next).toMatchObject({ width: 640, height: 480 });
    expect(setResizeBounds).toHaveBeenCalledWith(
      "maps",
      expect.objectContaining({
        width: 640,
        height: 480,
      }),
    );
    expect(adapter.getMonitors).not.toHaveBeenCalled();
    expect(store.write).not.toHaveBeenCalled();
  });

  it("uses one native transaction for collapse and expansion", async () => {
    const { adapter } = mockPanelAdapter();
    const setCollapsed = vi.fn(async () => undefined);
    adapter.setCollapsed = setCollapsed;
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));

    await controller.setPanelCollapsed("evidence", true);

    expect(setCollapsed).toHaveBeenCalledWith(
      "evidence",
      true,
      { x: 24, y: 24, width: 320, height: 64 },
      rect,
    );
    expect(adapter.setBounds).not.toHaveBeenCalledWith("evidence", expect.anything());
    expect(controller.getLayout()?.panels.evidence.collapsed).toBe(true);
  });

  it("expands a panel whose persisted layout starts collapsed", async () => {
    const { adapter } = mockPanelAdapter();
    const setCollapsed = vi.fn(async () => undefined);
    adapter.setCollapsed = setCollapsed;
    const controller = new PanelWindowController(adapter);
    const document = createDefaultLayout(monitor);
    const expandedBounds = document.panels.evidence.bounds;
    document.panels.evidence = {
      ...document.panels.evidence,
      collapsed: true,
      bounds: { ...expandedBounds, width: 320, height: 64 },
    };

    await controller.initialize(document);
    await controller.setPanelCollapsed("evidence", false);

    expect(adapter.create).toHaveBeenCalledWith("evidence", {
      x: 24,
      y: 24,
      width: 320,
      height: 64,
    });
    expect(setCollapsed).toHaveBeenCalledWith(
      "evidence",
      false,
      expandedBounds,
      expandedBounds,
    );
    expect(controller.getLayout()?.panels.evidence).toMatchObject({
      collapsed: false,
      bounds: expandedBounds,
    });
  });

  it("reveals controls when rescue is invoked with every panel hidden", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    const document = createDefaultLayout(monitor);
    for (const panel of Object.values(document.panels)) panel.visible = false;
    await controller.initialize(document);
    calls.length = 0;

    await expect(controller.rescueInteraction()).resolves.toBe("controls");
    expect(controller.getLayout()?.panels.controls.visible).toBe(true);
    expect(controller.getMode()).toBe("edit");
    expect(calls).toContain("show:controls");
    expect(calls).toContain("focus:controls");
  });

  it("toggles every panel with the global overlay action", async () => {
    const { adapter, calls } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));
    calls.length = 0;

    await controller.toggleOverlay();
    expect(Object.values(controller.getLayout()!.panels).every((panel) => !panel.visible)).toBe(
      true,
    );

    calls.length = 0;
    await controller.toggleOverlay();
    expect(Object.values(controller.getLayout()!.panels).every((panel) => panel.visible)).toBe(
      true,
    );
    expect(calls).toContain("show:controls");
    expect(calls).toContain("show:maps");
  });

  it("keeps the previous collapse state when native resize fails", async () => {
    const { adapter } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));
    vi.mocked(adapter.setBounds).mockRejectedValueOnce(new Error("resize denied"));

    await expect(controller.setPanelCollapsed("evidence", true)).rejects.toThrow("resize denied");
    expect(controller.getLayout()?.panels.evidence.collapsed).toBe(false);
    expect(controller.getLayout()?.panels.evidence.bounds).toEqual(rect);
  });

  it("resizes only the vertical axis using monitor-safe minimum bounds", async () => {
    const { adapter } = mockPanelAdapter();
    const controller = new PanelWindowController(adapter);
    await controller.initialize(createDefaultLayout(monitor));

    const next = await controller.resizePanelVertically("evidence", 1);
    expect(next).toEqual({ ...rect, height: 820 });
    expect(adapter.setBounds).toHaveBeenLastCalledWith("evidence", next);
    expect(controller.getLayout()?.panels.evidence.bounds).toEqual(next);
  });
});
