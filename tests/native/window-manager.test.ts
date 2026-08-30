import { describe, expect, it, vi } from "vitest";

import {
  assertOpacity,
  assertPosition,
  overlayWindowCommands,
  OverlayWindowController,
  TauriOverlayWindowAdapter,
  WindowAdapterError,
  connectTrayReset,
  type OverlayPosition,
  type OverlayPositionStore,
  type OverlayWindowAdapter,
  type Invoke,
} from "../../apps/desktop/src/native/window";

function mockAdapter() {
  const show = vi.fn<() => Promise<void>>(async () => undefined);
  const hide = vi.fn<() => Promise<void>>(async () => undefined);
  const setAlwaysOnTop = vi.fn<(value: boolean) => Promise<void>>(async () => undefined);
  const setClickThrough = vi.fn<(value: boolean) => Promise<void>>(async () => undefined);
  const startDragging = vi.fn<() => Promise<void>>(async () => undefined);
  const setOpacity = vi.fn<(value: number) => Promise<void>>(async () => undefined);
  const setPosition = vi.fn<(position: OverlayPosition) => Promise<void>>(async () => undefined);
  const resetPosition = vi.fn<() => Promise<void>>(async () => undefined);
  return {
    show,
    hide,
    setAlwaysOnTop,
    setClickThrough,
    startDragging,
    setOpacity,
    setPosition,
    resetPosition,
  } satisfies OverlayWindowAdapter & {
    setPosition: (position: OverlayPosition) => Promise<void>;
    resetPosition: () => Promise<void>;
  };
}

describe("Tauri overlay window seam", () => {
  it("maps adapter methods to stable IPC commands and validates boundary values", async () => {
    const calls: Array<{ command: string; args?: Readonly<Record<string, unknown>> }> = [];
    const invokeImpl: Invoke = async <T>(
      command: string,
      args?: Readonly<Record<string, unknown>>,
    ) => {
      if (args === undefined) calls.push({ command });
      else calls.push({ command, args });
      return undefined as T;
    };
    const adapter = new TauriOverlayWindowAdapter(invokeImpl);

    await adapter.show();
    await adapter.hide();
    await adapter.setAlwaysOnTop(true);
    await adapter.setClickThrough(false);
    await adapter.startDragging();
    await adapter.setOpacity(0.75);
    await adapter.setPosition({ x: 10.4, y: -20.6 });
    await adapter.resetPosition();

    expect(calls).toEqual([
      { command: overlayWindowCommands.show, args: undefined },
      { command: overlayWindowCommands.hide, args: undefined },
      { command: overlayWindowCommands.setAlwaysOnTop, args: { value: true } },
      { command: overlayWindowCommands.setClickThrough, args: { value: false } },
      { command: overlayWindowCommands.startDragging, args: undefined },
      { command: overlayWindowCommands.setOpacity, args: { value: 0.75 } },
      { command: overlayWindowCommands.setPosition, args: { x: 10, y: -21 } },
      { command: overlayWindowCommands.resetPosition, args: undefined },
    ]);
    expect(() => assertOpacity(Number.NaN)).toThrow(WindowAdapterError);
    expect(() => assertOpacity(-0.1)).toThrow(WindowAdapterError);
    expect(() => assertOpacity(1.1)).toThrow(WindowAdapterError);
    expect(() => assertPosition({ x: Infinity, y: 0 })).toThrow(WindowAdapterError);
  });

  it("toggles visibility, click-through and always-on-top through a mock adapter", async () => {
    const adapter = mockAdapter();
    const controller = new OverlayWindowController(adapter);

    expect(controller.isVisible()).toBe(false);
    expect(controller.isClickThrough()).toBe(false);
    expect(controller.isAlwaysOnTop()).toBe(true);
    expect(await controller.toggleVisibility()).toBe(true);
    expect(await controller.toggleVisibility()).toBe(false);
    await controller.setInteractive(true);
    await controller.setInteractive(false);
    await controller.setAlwaysOnTop(false);
    await controller.setOpacity(0.5);

    expect(controller.isVisible()).toBe(false);
    expect(controller.isClickThrough()).toBe(true);
    expect(controller.isAlwaysOnTop()).toBe(false);
    expect(controller.getOpacity()).toBe(0.5);
    expect(adapter.show).toHaveBeenCalledOnce();
    expect(adapter.hide).toHaveBeenCalledOnce();
    expect(adapter.setClickThrough).toHaveBeenNthCalledWith(1, false);
    expect(adapter.setClickThrough).toHaveBeenNthCalledWith(2, true);
    expect(adapter.setAlwaysOnTop).toHaveBeenCalledWith(false);
    expect(adapter.setOpacity).toHaveBeenCalledWith(0.5);
  });

  it("persists, restores, rounds and resets positions", async () => {
    const adapter = mockAdapter();
    let stored: OverlayPosition | null = null;
    const store: OverlayPositionStore = {
      read: vi.fn(async () => stored),
      write: vi.fn(async (position) => {
        stored = position;
      }),
      clear: vi.fn(async () => {
        stored = null;
      }),
    };
    const controller = new OverlayWindowController(adapter, store);

    await controller.persistPosition({ x: 22.7, y: -8.2 });
    expect(stored).toEqual({ x: 23, y: -8 });
    expect(await controller.restorePosition()).toEqual({ x: 23, y: -8 });
    await controller.resetPosition();
    expect(adapter.resetPosition).toHaveBeenCalledOnce();
    expect(store.clear).toHaveBeenCalledOnce();
    expect(await controller.restorePosition()).toBeNull();
    await expect(controller.setOpacity(2)).rejects.toThrow(WindowAdapterError);

    const withoutStore = new OverlayWindowController(mockAdapter());
    await withoutStore.persistPosition({ x: 1, y: 2 });
    expect(await withoutStore.restorePosition()).toBeNull();
    await withoutStore.resetPosition();
  });

  it("connects a tray reset hook without coupling the tray implementation", async () => {
    const adapter = mockAdapter();
    const controller = new OverlayWindowController(adapter);
    let resetHandler: (() => Promise<void>) | undefined;
    const unsubscribe = vi.fn();
    const stop = connectTrayReset(
      {
        onResetPosition: (handler) => {
          resetHandler = handler;
          return unsubscribe;
        },
      },
      controller,
    );

    expect(resetHandler).toBeDefined();
    await resetHandler!();
    stop();
    expect(adapter.resetPosition).toHaveBeenCalledOnce();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
