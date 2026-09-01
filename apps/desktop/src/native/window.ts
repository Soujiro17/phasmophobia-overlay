import {
  createDefaultLayout,
  clampPanelVerticalBounds,
  getCollapsedPanelWidth,
  clampPanelBounds,
  COLLAPSED_PANEL_LOGICAL_HEIGHT,
  layoutDocumentV2Schema,
  logicalToPhysical,
  MIN_VISIBLE_WIDTH,
  monitorContextSchema,
  panelIds,
  panelIdSchema,
  readLayoutDocument,
  recoverHiddenPanels,
  type LayoutDocumentV2,
  type LayoutReadResult,
  type MonitorContext,
  type OverlayMode,
  type PanelId,
  type PanelLayout,
  type PhysicalRect,
} from "@phasmo/domain";

/** These names are the sole renderer/native IPC surface for panel windows. */
export const panelWindowCommands = {
  create: "panel_create",
  show: "panel_show",
  hide: "panel_hide",
  toggleOverlay: "panel_toggle_overlay",
  setCollapsed: "panel_set_collapsed",
  destroy: "panel_destroy",
  setBounds: "panel_set_bounds",
  setInteractive: "panel_set_interactive",
  setAlwaysOnTop: "panel_set_always_on_top",
  focus: "panel_focus",
  startDragging: "panel_start_dragging",
  resizeVertical: "panel_resize_vertical",
  resize: "panel_resize",
  setMode: "panel_set_mode",
  getMonitors: "panel_get_monitors",
  layoutRead: "panel_layout_read",
  layoutWrite: "panel_layout_write",
  layoutReset: "panel_layout_reset",
  getInteractionRescueStatus: "overlay_get_interaction_rescue_status",
} as const;

export const PANEL_WINDOW_STATE_EVENT = "overlay-panel-state" as const;

export type Invoke = <T>(command: string, args?: Readonly<Record<string, unknown>>) => Promise<T>;

export type PanelWindowState = Readonly<{
  mode: OverlayMode;
  layout: LayoutDocumentV2 | null;
  panels: Readonly<
    Record<
      PanelId,
      Readonly<{
        bounds: PhysicalRect;
        visible: boolean;
        collapsed: boolean;
        alwaysOnTop: boolean;
      }>
    >
  >;
}>;

export type PanelWindowStateSubscription = (
  handler: (state: PanelWindowState) => void,
) => Promise<() => void>;

export class WindowAdapterError extends Error {
  readonly code = "WINDOW_ADAPTER_ERROR" as const;

  constructor(
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "WindowAdapterError";
  }
}

const panelId = (value: PanelId): PanelId => {
  if (!panelIdSchema.safeParse(value).success) {
    throw new WindowAdapterError(`Unknown panel id: ${String(value)}`);
  }
  return value;
};

export function assertPhysicalRect(value: unknown): PhysicalRect {
  const result = layoutDocumentV2Schema.shape.monitor.shape.workArea.safeParse(value);
  if (!result.success) {
    throw new WindowAdapterError(
      "Panel bounds must use finite integer physical coordinates and positive dimensions",
    );
  }
  return result.data;
}

const payloadJson = (payload: unknown): unknown => {
  if (typeof payload !== "string") return payload;
  try {
    return JSON.parse(payload) as unknown;
  } catch {
    // Keep malformed native data as an untrusted value so layout loading can
    // safely fall back to defaults instead of applying unchecked geometry.
    return payload;
  }
};

export function parsePanelWindowState(payload: unknown): PanelWindowState | null {
  const parsed = payloadJson(payload);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const value = parsed as { mode?: unknown; layout?: unknown; panels?: unknown };
  if (value.mode !== "edit" && value.mode !== "gameplay") return null;
  const layoutResult =
    value.layout === null || value.layout === undefined
      ? { success: true as const, data: null }
      : layoutDocumentV2Schema.safeParse(value.layout);
  if (!layoutResult.success) return null;
  if (typeof value.panels !== "object" || value.panels === null || Array.isArray(value.panels))
    return null;
  const rawPanels = value.panels as Record<string, unknown>;
  const panels = {} as Record<PanelId, PanelWindowState["panels"][PanelId]>;
  for (const id of panelIds) {
    const raw = rawPanels[id];
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const panel = raw as Record<string, unknown>;
    let bounds: PhysicalRect;
    try {
      bounds = assertPhysicalRect(panel.bounds);
    } catch {
      return null;
    }
    if (
      typeof panel.visible !== "boolean" ||
      typeof panel.collapsed !== "boolean" ||
      typeof panel.alwaysOnTop !== "boolean"
    )
      return null;
    panels[id] = {
      bounds,
      visible: panel.visible,
      collapsed: panel.collapsed,
      alwaysOnTop: panel.alwaysOnTop,
    };
  }
  if (Object.keys(rawPanels).some((id) => !panelIds.includes(id as PanelId))) return null;
  return { mode: value.mode, layout: layoutResult.data, panels };
}

const callError = (operation: string, error: unknown): WindowAdapterError => {
  if (error instanceof WindowAdapterError) return error;
  const detail = error instanceof Error ? error.message : String(error);
  return new WindowAdapterError(`${operation} failed: ${detail}`, error);
};

export interface PanelWindowAdapter {
  create(id: PanelId, bounds: PhysicalRect): Promise<void>;
  show(id: PanelId): Promise<void>;
  hide(id: PanelId): Promise<void>;
  destroy(id: PanelId): Promise<void>;
  setBounds(id: PanelId, bounds: PhysicalRect): Promise<void>;
  setInteractive(id: PanelId, interactive: boolean): Promise<void>;
  /** Optional atomic global show/hide operation. */
  toggleOverlay?(): Promise<void>;
  /** Optional atomic collapse/expand operation with layout persistence. */
  setCollapsed?(
    id: PanelId,
    collapsed: boolean,
    bounds: PhysicalRect,
    expandedBounds: PhysicalRect,
  ): Promise<void>;
  /** Optional atomic mode transition; gameplay keeps Controls interactive. */
  setMode?(mode: OverlayMode): Promise<void>;
  setAlwaysOnTop(id: PanelId, value: boolean): Promise<void>;
  focus(id: PanelId): Promise<void>;
  startDragging(id: PanelId): Promise<void>;
  /** Optional for compatibility; falls back to setBounds when absent. */
  setVerticalBounds?(id: PanelId, bounds: PhysicalRect): Promise<void>;
  /** Optional native resize path; falls back to setBounds plus the layout store. */
  setResizeBounds?(id: PanelId, bounds: PhysicalRect): Promise<PhysicalRect>;
  getMonitors(): Promise<readonly MonitorContext[]>;
}

export interface PanelLayoutStore {
  read(): Promise<unknown | null>;
  write(document: LayoutDocumentV2): Promise<void>;
  clear(): Promise<void>;
}

export class TauriPanelWindowAdapter implements PanelWindowAdapter {
  constructor(private readonly invoke: Invoke) {}

  create(id: PanelId, bounds: PhysicalRect): Promise<void> {
    const safeId = panelId(id);
    const safeBounds = assertPhysicalRect(bounds);
    return this.invoke<void>(panelWindowCommands.create, { id: safeId, ...safeBounds }).catch(
      (error) => {
        throw callError(`Creating ${safeId} panel`, error);
      },
    );
  }

  show(id: PanelId): Promise<void> {
    const safeId = panelId(id);
    return this.invoke<void>(panelWindowCommands.show, { id: safeId }).catch((error) => {
      throw callError(`Showing ${safeId} panel`, error);
    });
  }

  hide(id: PanelId): Promise<void> {
    const safeId = panelId(id);
    return this.invoke<void>(panelWindowCommands.hide, { id: safeId }).catch((error) => {
      throw callError(`Hiding ${safeId} panel`, error);
    });
  }

  destroy(id: PanelId): Promise<void> {
    const safeId = panelId(id);
    return this.invoke<void>(panelWindowCommands.destroy, { id: safeId }).catch((error) => {
      throw callError(`Destroying ${safeId} panel`, error);
    });
  }

  setBounds(id: PanelId, bounds: PhysicalRect): Promise<void> {
    const safeId = panelId(id);
    const safeBounds = assertPhysicalRect(bounds);
    return this.invoke<void>(panelWindowCommands.setBounds, { id: safeId, ...safeBounds }).catch(
      (error) => {
        throw callError(`Moving ${safeId} panel`, error);
      },
    );
  }

  setInteractive(id: PanelId, interactive: boolean): Promise<void> {
    const safeId = panelId(id);
    if (typeof interactive !== "boolean") {
      throw new WindowAdapterError("Panel interactive state must be boolean");
    }
    return this.invoke<void>(panelWindowCommands.setInteractive, { id: safeId, interactive }).catch(
      (error) => {
        throw callError(`Changing ${safeId} panel interaction`, error);
      },
    );
  }

  setMode(mode: OverlayMode): Promise<void> {
    if (mode !== "edit" && mode !== "gameplay") {
      throw new WindowAdapterError(`Unsupported overlay mode: ${String(mode)}`);
    }
    return this.invoke<void>(panelWindowCommands.setMode, { mode }).catch((error) => {
      throw callError(`Entering ${mode} mode`, error);
    });
  }

  toggleOverlay(): Promise<void> {
    return this.invoke<void>(panelWindowCommands.toggleOverlay).catch((error) => {
      throw callError("Toggling all panels", error);
    });
  }

  setCollapsed(
    id: PanelId,
    collapsed: boolean,
    bounds: PhysicalRect,
    expandedBounds: PhysicalRect,
  ): Promise<void> {
    const safeId = panelId(id);
    if (typeof collapsed !== "boolean") {
      throw new WindowAdapterError("Collapsed state must be boolean");
    }
    const safeBounds = assertPhysicalRect(bounds);
    const safeExpandedBounds = assertPhysicalRect(expandedBounds);
    return this.invoke<void>(panelWindowCommands.setCollapsed, {
      id: safeId,
      collapsed,
      ...safeBounds,
      expandedX: safeExpandedBounds.x,
      expandedY: safeExpandedBounds.y,
      expandedWidth: safeExpandedBounds.width,
      expandedHeight: safeExpandedBounds.height,
    }).catch((error) => {
      throw callError(`${collapsed ? "Collapsing" : "Expanding"} ${safeId} panel`, error);
    });
  }

  setAlwaysOnTop(id: PanelId, value: boolean): Promise<void> {
    const safeId = panelId(id);
    if (typeof value !== "boolean") {
      throw new WindowAdapterError("Panel always-on-top state must be boolean");
    }
    return this.invoke<void>(panelWindowCommands.setAlwaysOnTop, { id: safeId, value }).catch(
      (error) => {
        throw callError(`Changing ${safeId} panel z-order`, error);
      },
    );
  }

  focus(id: PanelId): Promise<void> {
    const safeId = panelId(id);
    return this.invoke<void>(panelWindowCommands.focus, { id: safeId }).catch((error) => {
      throw callError(`Focusing ${safeId} panel`, error);
    });
  }

  startDragging(id: PanelId): Promise<void> {
    const safeId = panelId(id);
    return this.invoke<void>(panelWindowCommands.startDragging, { id: safeId }).catch((error) => {
      throw callError(`Dragging ${safeId} panel`, error);
    });
  }

  setVerticalBounds(id: PanelId, bounds: PhysicalRect): Promise<void> {
    const safeId = panelId(id);
    const safeBounds = assertPhysicalRect(bounds);
    return this.invoke<void>(panelWindowCommands.resizeVertical, {
      id: safeId,
      ...safeBounds,
    }).catch((error) => {
      throw callError(`Resizing ${safeId} panel vertically`, error);
    });
  }

  setResizeBounds(id: PanelId, bounds: PhysicalRect): Promise<PhysicalRect> {
    const safeId = panelId(id);
    const safeBounds = assertPhysicalRect(bounds);
    return this.invoke<unknown>(panelWindowCommands.resize, { id: safeId, ...safeBounds })
      .then((response) => assertPhysicalRect(payloadJson(response)))
      .catch((error) => {
        throw callError(`Resizing ${safeId} panel`, error);
      });
  }

  async getMonitors(): Promise<readonly MonitorContext[]> {
    try {
      const response = await this.invoke<unknown>(panelWindowCommands.getMonitors);
      const parsed = monitorContextSchema.array().safeParse(payloadJson(response));
      if (!parsed.success) throw new WindowAdapterError("Native monitor response is invalid");
      return parsed.data;
    } catch (error) {
      throw callError("Reading native monitors", error);
    }
  }
}

export class TauriPanelLayoutStore implements PanelLayoutStore {
  constructor(private readonly invoke: Invoke) {}

  async read(): Promise<unknown | null> {
    try {
      const response = await this.invoke<unknown>(panelWindowCommands.layoutRead);
      return payloadJson(response) ?? null;
    } catch (error) {
      throw callError("Reading panel layout", error);
    }
  }

  async write(document: LayoutDocumentV2): Promise<void> {
    const parsed = layoutDocumentV2Schema.safeParse(document);
    if (!parsed.success) throw new WindowAdapterError("Cannot write an invalid panel layout");
    try {
      await this.invoke<void>(panelWindowCommands.layoutWrite, { document: parsed.data });
    } catch (error) {
      throw callError("Writing panel layout", error);
    }
  }

  async clear(): Promise<void> {
    try {
      await this.invoke<void>(panelWindowCommands.layoutReset);
    } catch (error) {
      throw callError("Resetting panel layout", error);
    }
  }

  /** Parse and normalize untrusted native data before a renderer applies it. */
  async load(
    monitor: MonitorContext,
    monitors: readonly MonitorContext[] = [monitor],
  ): Promise<LayoutReadResult> {
    const safeMonitor = monitorContextSchema.parse(monitor);
    const safeMonitors = monitorContextSchema.array().parse(monitors);
    try {
      const result = readLayoutDocument(await this.read(), safeMonitor, safeMonitors);
      if (
        result.recovered ||
        result.migrated ||
        result.reason === "normalized" ||
        result.reason === "empty"
      ) {
        await this.write(result.document);
      }
      return result;
    } catch (error) {
      throw callError("Loading panel layout", error);
    }
  }
}

type RecoveryState = Readonly<{
  error: WindowAdapterError | null;
  mode: OverlayMode;
}>;

/**
 * Stateful fan-out controller for P4. It deliberately tracks rectangles and
 * visibility but never creates a full-screen renderer hit surface.
 */
export class PanelWindowController {
  private mode: OverlayMode = "edit";
  private layout: LayoutDocumentV2 | null = null;
  private lastError: WindowAdapterError | null = null;
  private readonly panelAlwaysOnTop = new Map<PanelId, boolean>();
  private readonly stateSubscription: PanelWindowStateSubscription | undefined;

  constructor(
    private readonly adapter: PanelWindowAdapter,
    private readonly layoutStore?: TauriPanelLayoutStore,
    stateSubscription?: PanelWindowStateSubscription,
  ) {
    this.stateSubscription = stateSubscription;
  }

  getMode(): OverlayMode {
    return this.mode;
  }

  getRecoveryState(): RecoveryState {
    return { mode: this.mode, error: this.lastError };
  }

  getLayout(): LayoutDocumentV2 | null {
    return this.layout;
  }

  /** Apply the native authoritative snapshot received by every renderer. */
  applyState(state: PanelWindowState): void {
    this.mode = state.mode;
    this.layout = state.layout;
    for (const id of panelIds) this.panelAlwaysOnTop.set(id, state.panels[id].alwaysOnTop);
    this.lastError = null;
  }

  subscribeState(handler: (state: PanelWindowState) => void): Promise<() => void> {
    return this.stateSubscription?.(handler) ?? Promise.resolve(() => undefined);
  }

  async getMonitors(): Promise<readonly MonitorContext[]> {
    return this.operation("Reading native monitors", () => this.adapter.getMonitors());
  }

  private async operation<T>(label: string, action: () => Promise<T>): Promise<T> {
    try {
      const result = await action();
      this.lastError = null;
      return result;
    } catch (error) {
      const wrapped = callError(label, error);
      this.lastError = wrapped;
      throw wrapped;
    }
  }

  private visiblePanelIds(): PanelId[] {
    return panelIds.filter((id) => this.layout?.panels[id].visible ?? true);
  }

  private interactiveForMode(id: PanelId, mode: OverlayMode): boolean {
    return mode === "edit" || id === "controls";
  }

  async initialize(document: LayoutDocumentV2): Promise<void> {
    const parsed = layoutDocumentV2Schema.safeParse(document);
    if (!parsed.success) throw new WindowAdapterError("Cannot initialize an invalid panel layout");
    await this.operation("Initializing panel windows", async () => {
      // Materialize the complete native surface before applying any per-window
      // state. Every renderer can mount concurrently, so setting z-order or
      // interaction while another panel is still being created produces the
      // misleading "window is not available" startup alert.
      for (const id of panelIds) {
        await this.adapter.create(id, parsed.data.panels[id].bounds);
      }
      for (const id of panelIds) {
        await this.adapter.setAlwaysOnTop(id, true);
        this.panelAlwaysOnTop.set(id, true);
        await this.adapter.setInteractive(id, this.mode === "edit");
        if (parsed.data.panels[id].visible) await this.adapter.show(id);
        else await this.adapter.hide(id);
      }
      this.layout = parsed.data;
    });
  }

  async setMode(mode: OverlayMode): Promise<void> {
    if (mode !== "edit" && mode !== "gameplay") {
      throw new WindowAdapterError(`Unsupported overlay mode: ${String(mode)}`);
    }
    if (mode === this.mode) return;
    await this.operation(`Entering ${mode} mode`, async () => {
      if (this.adapter.setMode) {
        await this.adapter.setMode(mode);
        this.mode = mode;
        return;
      }
      // Native hit-testing changes happen before the renderer mode changes.
      const changed: PanelId[] = [];
      try {
        for (const id of this.visiblePanelIds()) {
          await this.adapter.setInteractive(id, this.interactiveForMode(id, mode));
          changed.push(id);
        }
      } catch (error) {
        // Do not leave a subset of panels click-through after a partial native
        // failure. Best-effort rollback preserves the prior mode's safety
        // invariant; the original error remains the recovery state.
        for (const id of changed.reverse()) {
          try {
            await this.adapter.setInteractive(id, this.interactiveForMode(id, this.mode));
          } catch {
            // Native state is unavailable; report the original operation
            // failure and leave recovery to the caller/rescue path.
          }
        }
        throw error;
      }
      this.mode = mode;
    });
  }

  async setInteractive(interactive: boolean): Promise<void> {
    await this.setMode(interactive ? "edit" : "gameplay");
  }

  async setPanelVisible(id: PanelId, visible: boolean): Promise<void> {
    const safeId = panelId(id);
    if (typeof visible !== "boolean")
      throw new WindowAdapterError("Panel visibility state must be boolean");
    await this.operation(`${visible ? "Showing" : "Hiding"} ${safeId} panel`, async () => {
      if (visible) {
        await this.adapter.show(safeId);
        try {
          // A panel may be shown while gameplay mode is active. Re-apply the
          // native state so showing it cannot reintroduce an interactive hit
          // surface or lose the overlay z-order.
          await this.adapter.setAlwaysOnTop(safeId, true);
          this.panelAlwaysOnTop.set(safeId, true);
          if (this.adapter.setMode) await this.adapter.setMode(this.mode);
          else
            await this.adapter.setInteractive(safeId, this.interactiveForMode(safeId, this.mode));
        } catch (error) {
          // Do not leave a newly shown panel as an untracked hit surface when
          // one of its follow-up native configuration calls fails.
          try {
            await this.adapter.hide(safeId);
          } catch {
            // Preserve the original configuration failure for the rescue path.
          }
          throw error;
        }
      } else await this.adapter.hide(safeId);
      if (!this.layout) return;
      const next = {
        ...this.layout,
        panels: { ...this.layout.panels, [safeId]: { ...this.layout.panels[safeId], visible } },
      };
      try {
        if (this.layoutStore) await this.layoutStore.write(next);
      } catch (error) {
        try {
          if (visible) await this.adapter.hide(safeId);
          else await this.adapter.show(safeId);
        } catch {
          // Keep the original persistence error as the actionable failure.
        }
        throw error;
      }
      this.layout = next;
    });
  }

  async showPanel(id: PanelId): Promise<void> {
    await this.setPanelVisible(id, true);
  }

  async hidePanel(id: PanelId): Promise<void> {
    await this.setPanelVisible(id, false);
  }

  async setPanelBounds(id: PanelId, bounds: PhysicalRect): Promise<void> {
    const safeId = panelId(id);
    const safeBounds = assertPhysicalRect(bounds);
    const previousLayout = this.layout;
    const previousBounds = previousLayout?.panels[safeId].bounds;
    await this.operation(`Moving ${safeId} panel`, async () => {
      await this.adapter.setBounds(safeId, safeBounds);
      const current = this.layout?.panels[safeId];
      if (this.layout && current) {
        const expandedBounds = current.collapsed
          ? {
              ...current.expandedBounds,
              x: current.expandedBounds.x + safeBounds.x - current.bounds.x,
              y: current.expandedBounds.y + safeBounds.y - current.bounds.y,
            }
          : safeBounds;
        const next: PanelLayout = { ...current, bounds: safeBounds, expandedBounds };
        const nextLayout = { ...this.layout, panels: { ...this.layout.panels, [safeId]: next } };
        try {
          if (this.layoutStore) await this.layoutStore.write(nextLayout);
        } catch (error) {
          if (previousBounds) {
            try {
              await this.adapter.setBounds(safeId, previousBounds);
            } catch {
              // Keep the persistence error as the primary recovery message.
            }
          }
          throw error;
        }
        this.layout = nextLayout;
      }
    });
  }

  async setPanelCollapsed(id: PanelId, collapsed: boolean, bounds?: PhysicalRect): Promise<void> {
    const safeId = panelId(id);
    if (typeof collapsed !== "boolean")
      throw new WindowAdapterError("Collapsed state must be boolean");
    if (!this.layout) return;
    const previousLayout = this.layout;
    const previousBounds = previousLayout.panels[safeId].bounds;
    const current = previousLayout.panels[safeId];
    const moved = bounds ?? current.bounds;
    const monitors = await this.getMonitors();
    const monitor =
      monitors.find((candidate) => {
        const right = candidate.workArea.x + candidate.workArea.width;
        const bottom = candidate.workArea.y + candidate.workArea.height;
        return (
          moved.x < right &&
          moved.x + moved.width > candidate.workArea.x &&
          moved.y < bottom &&
          moved.y + moved.height > candidate.workArea.y
        );
      }) ?? monitors[0];
    if (!monitor) throw new WindowAdapterError("No monitor is available for panel collapse");
    const translatedExpanded = bounds
      ? current.collapsed
        ? {
            ...current.expandedBounds,
            x: current.expandedBounds.x + bounds.x - current.bounds.x,
            y: current.expandedBounds.y + bounds.y - current.bounds.y,
          }
        : bounds
      : current.expandedBounds;
    const expandedBounds = translatedExpanded;
    const collapsedHeight = logicalToPhysical(
      COLLAPSED_PANEL_LOGICAL_HEIGHT,
      monitor.dpi,
    );
    const collapsedWidth = Math.max(
      MIN_VISIBLE_WIDTH,
      Math.min(moved.width, getCollapsedPanelWidth(monitor)),
    );
    const nextBounds = collapsed
      ? {
          x: moved.x,
          y: moved.y,
          width: collapsedWidth,
          height: collapsedHeight,
        }
      : expandedBounds;
    const nextLayout = {
      ...previousLayout,
      panels: {
        ...previousLayout.panels,
        [safeId]: { ...current, collapsed, bounds: nextBounds, expandedBounds },
      },
    };
    await this.operation(`${collapsed ? "Collapsing" : "Expanding"} ${safeId} panel`, async () => {
      if (this.adapter.setCollapsed) {
        await this.adapter.setCollapsed(safeId, collapsed, nextBounds, expandedBounds);
        this.layout = nextLayout;
        return;
      }
      try {
        if (bounds) await this.adapter.setBounds(safeId, moved);
        await this.adapter.setBounds(safeId, nextBounds);
      } catch (error) {
        // Moving and collapsing are one user action. Restore the rectangle
        // that was visible before the action if either native call fails.
        try {
          await this.adapter.setBounds(safeId, previousBounds);
        } catch {
          // Preserve the original native failure as the actionable error.
        }
        throw error;
      }
      try {
        if (this.layoutStore) await this.layoutStore.write(nextLayout);
      } catch (error) {
        try {
          await this.adapter.setBounds(safeId, previousBounds);
        } catch {
          // Keep the original persistence failure visible to the caller.
        }
        throw error;
      }
      this.layout = nextLayout;
    });
  }

  /** Apply the shared vertical-only bounds contract and persist atomically. */
  async resizePanelVertically(id: PanelId, requestedHeight: number): Promise<PhysicalRect> {
    const safeId = panelId(id);
    if (!this.layout) throw new WindowAdapterError("Cannot resize before panel layout is loaded");
    const current = this.layout.panels[safeId];
    const previousLayout = this.layout;
    const monitors = await this.getMonitors();
    const monitor =
      monitors.find((candidate) => {
        const right = candidate.workArea.x + candidate.workArea.width;
        const bottom = candidate.workArea.y + candidate.workArea.height;
        return (
          current.bounds.x < right &&
          current.bounds.x + current.bounds.width > candidate.workArea.x &&
          current.bounds.y < bottom &&
          current.bounds.y + current.bounds.height > candidate.workArea.y
        );
      }) ?? monitors[0];
    if (!monitor) throw new WindowAdapterError("No monitor is available for panel resize");
    const nextBounds = clampPanelVerticalBounds(safeId, current.bounds, requestedHeight, monitor);
    await this.operation(`Resizing ${safeId} panel vertically`, async () => {
      const usesNativeResizeCommand = Boolean(this.adapter.setVerticalBounds);
      if (usesNativeResizeCommand) await this.adapter.setVerticalBounds!(safeId, nextBounds);
      else await this.adapter.setBounds(safeId, nextBounds);
      const nextPanel = {
        ...current,
        bounds: nextBounds,
        expandedBounds: current.collapsed
          ? { ...current.expandedBounds, height: nextBounds.height }
          : nextBounds,
      };
      const nextLayout = {
        ...previousLayout,
        panels: { ...previousLayout.panels, [safeId]: nextPanel },
      };
      try {
        // panel_resize_vertical is already an atomic native operation that
        // persists and broadcasts the layout. Writing it again here doubles
        // disk I/O and state fan-out during pointer-driven resizing.
        if (this.layoutStore && !usesNativeResizeCommand) await this.layoutStore.write(nextLayout);
      } catch (error) {
        try {
          await this.adapter.setBounds(safeId, current.bounds);
        } catch {
          // Keep the persistence error as the primary failure.
        }
        throw error;
      }
      this.layout = nextLayout;
    });
    return nextBounds;
  }

  async resizePanel(
    id: PanelId,
    requestedWidth: number,
    requestedHeight: number,
  ): Promise<PhysicalRect> {
    const safeId = panelId(id);
    if (!this.layout) throw new WindowAdapterError("Cannot resize before panel layout is loaded");
    const current = this.layout.panels[safeId];
    const previousLayout = this.layout;
    const usesNativeResizeCommand = Boolean(this.adapter.setResizeBounds);
    if (usesNativeResizeCommand) {
      const requestedBounds = assertPhysicalRect({
        ...current.bounds,
        width: requestedWidth,
        height: requestedHeight,
      });
      return this.operation(`Resizing ${safeId} panel`, async () => {
        const nextBounds = await this.adapter.setResizeBounds!(safeId, requestedBounds);
        const nextPanel = {
          ...current,
          bounds: nextBounds,
          expandedBounds: current.collapsed
            ? { ...current.expandedBounds, width: nextBounds.width, height: nextBounds.height }
            : nextBounds,
        };
        this.layout = {
          ...previousLayout,
          panels: { ...previousLayout.panels, [safeId]: nextPanel },
        };
        return nextBounds;
      });
    }
    const monitors = await this.getMonitors();
    const monitor =
      monitors.find((candidate) => {
        const right = candidate.workArea.x + candidate.workArea.width;
        const bottom = candidate.workArea.y + candidate.workArea.height;
        return (
          current.bounds.x < right &&
          current.bounds.x + current.bounds.width > candidate.workArea.x &&
          current.bounds.y < bottom &&
          current.bounds.y + current.bounds.height > candidate.workArea.y
        );
      }) ?? monitors[0];
    if (!monitor) throw new WindowAdapterError("No monitor is available for panel resize");
    const nextBounds = clampPanelBounds(
      safeId,
      current.bounds,
      requestedWidth,
      requestedHeight,
      monitor,
    );
    await this.operation(`Resizing ${safeId} panel`, async () => {
      await this.adapter.setBounds(safeId, nextBounds);
      const nextPanel = {
        ...current,
        bounds: nextBounds,
        expandedBounds: current.collapsed
          ? { ...current.expandedBounds, width: nextBounds.width, height: nextBounds.height }
          : nextBounds,
      };
      const nextLayout = {
        ...previousLayout,
        panels: { ...previousLayout.panels, [safeId]: nextPanel },
      };
      try {
        if (this.layoutStore && !usesNativeResizeCommand) await this.layoutStore.write(nextLayout);
      } catch (error) {
        try {
          await this.adapter.setBounds(safeId, current.bounds);
        } catch {
          /* preserve persistence error */
        }
        throw error;
      }
      this.layout = nextLayout;
    });
    return nextBounds;
  }

  async recoverPanels(invocation = 1): Promise<PanelId | null> {
    if (!this.layout) return null;
    const recovery = recoverHiddenPanels(this.layout, invocation);
    for (const id of recovery.shownPanelIds) await this.showPanel(id);
    if (recovery.focusPanelId) await this.focusPanel(recovery.focusPanelId);
    return recovery.focusPanelId;
  }

  /** Toggle all visible panels, while guaranteeing recovery from all-hidden state. */
  async toggleOverlay(): Promise<PanelId | null> {
    if (!this.layout) return null;
    const visible = this.visiblePanelIds();
    if (this.adapter.toggleOverlay) {
      await this.operation("Toggling all panels", async () => {
        await this.adapter.toggleOverlay!();
        const visibleAfterToggle = visible.length === 0;
        this.layout = {
          ...this.layout!,
          panels: Object.fromEntries(
            panelIds.map((id) => [
              id,
              { ...this.layout!.panels[id], visible: visibleAfterToggle },
            ]),
          ) as LayoutDocumentV2["panels"],
        };
      });
      return null;
    }
    // This shortcut is the global show/hide action, so a second invocation
    // must restore every panel, including Controls. The rescue shortcut keeps
    // its separate one-panel recovery behavior.
    if (visible.length === 0) return this.recoverPanels(2);
    const hidden: PanelId[] = [];
    try {
      for (const id of visible) {
        await this.hidePanel(id);
        hidden.push(id);
      }
    } catch (error) {
      // A global toggle is atomic from the user's perspective: do not strand
      // earlier panels hidden when a later native operation fails.
      for (const id of hidden.reverse()) {
        try {
          await this.showPanel(id);
        } catch {
          // Keep the original failure visible; rescue remains the fallback.
        }
      }
      throw error;
    }
    return null;
  }

  async focusPanel(id: PanelId): Promise<boolean> {
    const safeId = panelId(id);
    if (this.mode !== "edit" || !(this.layout?.panels[safeId].visible ?? true)) return false;
    await this.operation(`Focusing ${safeId} panel`, () => this.adapter.focus(safeId));
    return true;
  }

  async startPanelDragging(id: PanelId): Promise<boolean> {
    const safeId = panelId(id);
    if (this.mode !== "edit" || !(this.layout?.panels[safeId].visible ?? true)) return false;
    await this.operation(`Dragging ${safeId} panel`, () => this.adapter.startDragging(safeId));
    return true;
  }

  async rescueInteraction(): Promise<PanelId | null> {
    let visible = this.visiblePanelIds();
    if (visible.length === 0 && this.layout) {
      await this.recoverPanels(1);
      visible = this.visiblePanelIds();
    }
    await this.operation("Restoring panel interaction", async () => {
      const changed: PanelId[] = [];
      try {
        for (const id of visible) {
          await this.adapter.setInteractive(id, true);
          changed.push(id);
        }
      } catch (error) {
        for (const id of changed.reverse()) {
          try {
            await this.adapter.setInteractive(id, this.interactiveForMode(id, this.mode));
          } catch {
            // Preserve the original failure; the visible controls remain the
            // fallback when native rescue cannot complete.
          }
        }
        throw error;
      }
      this.mode = "edit";
    });
    const focusId = visible.includes("controls") ? "controls" : (visible[0] ?? null);
    if (focusId) await this.focusPanel(focusId);
    return focusId;
  }

  async setAlwaysOnTop(value: boolean): Promise<void> {
    if (typeof value !== "boolean")
      throw new WindowAdapterError("Always-on-top state must be boolean");
    await this.operation("Changing panel z-order", async () => {
      const changed: PanelId[] = [];
      const previous = new Map<PanelId, boolean>();
      try {
        for (const id of this.visiblePanelIds()) {
          previous.set(id, this.panelAlwaysOnTop.get(id) ?? true);
          await this.adapter.setAlwaysOnTop(id, value);
          this.panelAlwaysOnTop.set(id, value);
          changed.push(id);
        }
      } catch (error) {
        // Z-order is global overlay safety state too: a partial fan-out can
        // strand one panel above the game while its siblings are restored.
        for (const id of changed.reverse()) {
          const prior = previous.get(id) ?? true;
          try {
            await this.adapter.setAlwaysOnTop(id, prior);
            this.panelAlwaysOnTop.set(id, prior);
          } catch {
            // Preserve the original failure; native rescue can reassert topmost.
          }
        }
        throw error;
      }
    });
  }

  /** Compatibility method for the pre-P4 shell: the controls header owns drag intent. */
  async startDragging(): Promise<void> {
    await this.startPanelDragging("controls");
  }

  async resetLayout(monitor: MonitorContext): Promise<LayoutDocumentV2> {
    const safeMonitor = monitorContextSchema.parse(monitor);
    const document = createDefaultLayout(safeMonitor);
    await this.operation("Resetting panel layout", async () => {
      if (this.layoutStore) await this.layoutStore.clear();
      await this.initialize(document);
      if (this.layoutStore) await this.layoutStore.write(document);
    });
    return document;
  }

  async loadLayout(monitor: MonitorContext): Promise<LayoutReadResult> {
    const safeMonitor = monitorContextSchema.parse(monitor);
    if (!this.layoutStore) {
      const result = readLayoutDocument(null, safeMonitor);
      this.layout = result.document;
      return result;
    }
    const monitors = await this.getMonitors();
    const result = await this.operation("Loading panel layout", () =>
      this.layoutStore!.load(safeMonitor, monitors),
    );
    this.layout = result.document;
    return result;
  }

  async persistLayout(document: LayoutDocumentV2): Promise<void> {
    const parsed = layoutDocumentV2Schema.safeParse(document);
    if (!parsed.success) throw new WindowAdapterError("Cannot persist an invalid panel layout");
    if (!this.layoutStore) {
      this.layout = parsed.data;
      return;
    }
    await this.operation("Persisting panel layout", async () => {
      await this.layoutStore!.write(parsed.data);
      this.layout = parsed.data;
    });
  }
}

/** Legacy names remain source-compatible while routing exclusively to panel IPC. */
export const overlayWindowCommands = panelWindowCommands;
export const TauriOverlayWindowAdapter = TauriPanelWindowAdapter;
export class OverlayWindowController extends PanelWindowController {}

export type OverlayPosition = Readonly<{ x: number; y: number }>;
export type OverlayWindowAdapter = PanelWindowAdapter;
export type OverlayPositionAdapter = PanelLayoutStore;
