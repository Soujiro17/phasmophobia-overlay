/** IPC names are intentionally stable: Rust commands and the renderer share this contract. */
export const overlayWindowCommands = {
  show: "overlay_show",
  hide: "overlay_hide",
  setAlwaysOnTop: "overlay_set_always_on_top",
  setClickThrough: "overlay_set_click_through",
  getInteractionRescueStatus: "overlay_get_interaction_rescue_status",
  startDragging: "overlay_start_dragging",
  setOpacity: "overlay_set_opacity",
  setPosition: "overlay_set_position",
  resetPosition: "overlay_reset_position",
} as const;

export type OverlayPosition = Readonly<{ x: number; y: number }>;

export type Invoke = <T>(command: string, args?: Readonly<Record<string, unknown>>) => Promise<T>;

export interface OverlayWindowAdapter {
  show(): Promise<void>;
  hide(): Promise<void>;
  setAlwaysOnTop(value: boolean): Promise<void>;
  setClickThrough(value: boolean): Promise<void>;
  startDragging(): Promise<void>;
  setOpacity(value: number): Promise<void>;
}

export interface OverlayPositionAdapter {
  setPosition(position: OverlayPosition): Promise<void>;
  resetPosition(): Promise<void>;
}

export class WindowAdapterError extends Error {
  readonly code = "WINDOW_ADAPTER_ERROR" as const;

  constructor(message: string) {
    super(message);
    this.name = "WindowAdapterError";
  }
}

export function assertOpacity(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new WindowAdapterError("Opacity must be a finite number between 0 and 1");
  }
  return value;
}

export function assertPosition(position: OverlayPosition): OverlayPosition {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    throw new WindowAdapterError("Window position must contain finite coordinates");
  }
  return { x: Math.round(position.x), y: Math.round(position.y) };
}

/** Production wiring supplies Tauri's invoke; tests supply a deterministic mock. */
export class TauriOverlayWindowAdapter implements OverlayWindowAdapter, OverlayPositionAdapter {
  constructor(private readonly invoke: Invoke) {}

  show(): Promise<void> {
    return this.invoke<void>(overlayWindowCommands.show);
  }

  hide(): Promise<void> {
    return this.invoke<void>(overlayWindowCommands.hide);
  }

  setAlwaysOnTop(value: boolean): Promise<void> {
    return this.invoke<void>(overlayWindowCommands.setAlwaysOnTop, { value });
  }

  setClickThrough(value: boolean): Promise<void> {
    return this.invoke<void>(overlayWindowCommands.setClickThrough, { value });
  }

  startDragging(): Promise<void> {
    return this.invoke<void>(overlayWindowCommands.startDragging);
  }

  setOpacity(value: number): Promise<void> {
    return this.invoke<void>(overlayWindowCommands.setOpacity, {
      value: assertOpacity(value),
    });
  }

  setPosition(position: OverlayPosition): Promise<void> {
    const safePosition = assertPosition(position);
    return this.invoke<void>(overlayWindowCommands.setPosition, safePosition);
  }

  resetPosition(): Promise<void> {
    return this.invoke<void>(overlayWindowCommands.resetPosition);
  }
}

export interface OverlayPositionStore {
  read(): Promise<OverlayPosition | null>;
  write(position: OverlayPosition): Promise<void>;
  clear(): Promise<void>;
}

/** A tray implementation can connect its reset item without depending on Tauri APIs. */
export interface OverlayTrayAdapter {
  onResetPosition(handler: () => Promise<void>): () => void;
}

export class OverlayWindowController {
  private visible = false;
  private clickThrough = false;
  private alwaysOnTop = true;
  private opacity = 1;

  constructor(
    private readonly adapter: OverlayWindowAdapter & OverlayPositionAdapter,
    private readonly positionStore?: OverlayPositionStore,
  ) {}

  isVisible(): boolean {
    return this.visible;
  }

  isClickThrough(): boolean {
    return this.clickThrough;
  }

  isAlwaysOnTop(): boolean {
    return this.alwaysOnTop;
  }

  getOpacity(): number {
    return this.opacity;
  }

  async toggleVisibility(): Promise<boolean> {
    const next = !this.visible;
    if (next) await this.adapter.show();
    else await this.adapter.hide();
    this.visible = next;
    return next;
  }

  async setInteractive(interactive: boolean): Promise<void> {
    const nextClickThrough = !interactive;
    await this.adapter.setClickThrough(nextClickThrough);
    this.clickThrough = nextClickThrough;
  }

  async startDragging(): Promise<void> {
    await this.adapter.startDragging();
  }

  async setAlwaysOnTop(value: boolean): Promise<void> {
    await this.adapter.setAlwaysOnTop(value);
    this.alwaysOnTop = value;
  }

  async setOpacity(value: number): Promise<void> {
    const safeValue = assertOpacity(value);
    await this.adapter.setOpacity(safeValue);
    this.opacity = safeValue;
  }

  async persistPosition(position: OverlayPosition): Promise<void> {
    if (!this.positionStore) return;
    await this.positionStore.write(assertPosition(position));
  }

  async restorePosition(): Promise<OverlayPosition | null> {
    if (!this.positionStore) return null;
    const position = await this.positionStore.read();
    if (!position) return null;
    const safePosition = assertPosition(position);
    await this.adapter.setPosition(safePosition);
    return safePosition;
  }

  async resetPosition(): Promise<void> {
    await this.adapter.resetPosition();
    await this.positionStore?.clear();
  }
}

export function connectTrayReset(
  tray: OverlayTrayAdapter,
  controller: OverlayWindowController,
): () => void {
  return tray.onResetPosition(() => controller.resetPosition());
}
