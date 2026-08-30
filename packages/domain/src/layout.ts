import { z } from "zod";
import { panelIdSchema, type PanelId } from "./schemas.ts";

export const LAYOUT_SCHEMA_VERSION = 2 as const;
export const RESCUE_SHORTCUT = "CTRL+SHIFT+I" as const;
export const DEFAULT_TOGGLE_EDIT_MODE_SHORTCUT = "CTRL+SHIFT+P" as const;
export const DPI_BASELINE = 96 as const;
export const MIN_VISIBLE_WIDTH = 48 as const;
export const MIN_VISIBLE_HEIGHT = 32 as const;
export const MAX_VIRTUAL_COORDINATE = 10_000_000 as const;
export const MAX_RECT_DIMENSION = 10_000_000 as const;

export const panelIds = [
  "evidence",
  "timers",
  "bpm",
  "controls",
] as const satisfies readonly PanelId[];

export const physicalRectSchema = z
  .object({
    x: z.number().finite().int().min(-MAX_VIRTUAL_COORDINATE).max(MAX_VIRTUAL_COORDINATE),
    y: z.number().finite().int().min(-MAX_VIRTUAL_COORDINATE).max(MAX_VIRTUAL_COORDINATE),
    width: z.number().finite().int().positive().max(MAX_RECT_DIMENSION),
    height: z.number().finite().int().positive().max(MAX_RECT_DIMENSION),
  })
  .strict()
  .superRefine((rect, context) => {
    if (rect.x + rect.width > MAX_VIRTUAL_COORDINATE) {
      context.addIssue({
        code: "too_big",
        maximum: MAX_VIRTUAL_COORDINATE,
        origin: "number",
        inclusive: true,
        path: ["x"],
        message: "Rectangle right edge exceeds the bounded virtual screen",
      });
    }
    if (rect.y + rect.height > MAX_VIRTUAL_COORDINATE) {
      context.addIssue({
        code: "too_big",
        maximum: MAX_VIRTUAL_COORDINATE,
        origin: "number",
        inclusive: true,
        path: ["y"],
        message: "Rectangle bottom edge exceeds the bounded virtual screen",
      });
    }
  });
export type PhysicalRect = z.infer<typeof physicalRectSchema>;

export const monitorContextSchema = z
  .object({
    id: z.string().trim().min(1),
    workArea: physicalRectSchema,
    dpi: z.number().finite().positive().min(48).max(768),
  })
  .strict();
export type MonitorContext = z.infer<typeof monitorContextSchema>;

const layoutMonitorSchema = z
  .object({
    id: z.string().trim().min(1).nullable(),
    workArea: physicalRectSchema,
    dpi: z.number().finite().positive().min(48).max(768),
  })
  .strict();

export const panelLayoutSchema = z
  .object({
    id: panelIdSchema,
    visible: z.boolean(),
    collapsed: z.boolean(),
    bounds: physicalRectSchema,
    expandedBounds: physicalRectSchema,
    zIndex: z.number().finite().int().min(0).max(1_000_000),
  })
  .strict();
export type PanelLayout = z.infer<typeof panelLayoutSchema>;

const panelLayoutRecordSchema = z
  .object({
    evidence: panelLayoutSchema,
    timers: panelLayoutSchema,
    bpm: panelLayoutSchema,
    controls: panelLayoutSchema,
  })
  .strict()
  .superRefine((panels, context) => {
    for (const id of panelIds) {
      if (panels[id].id !== id) {
        context.addIssue({
          code: "custom",
          path: [id, "id"],
          message: `Panel record ${id} must contain matching id`,
        });
      }
    }
  });

export const layoutDocumentV2Schema = z
  .object({
    schemaVersion: z.literal(LAYOUT_SCHEMA_VERSION),
    monitor: layoutMonitorSchema,
    panels: panelLayoutRecordSchema,
  })
  .strict();
export type LayoutDocumentV2 = z.infer<typeof layoutDocumentV2Schema>;

export type LayoutReadReason =
  "empty" | "valid" | "normalized" | "migrated" | "corrupt" | "future-schema";

export type LayoutReadResult = Readonly<{
  document: LayoutDocumentV2;
  reason: LayoutReadReason;
  migrated: boolean;
  recovered: boolean;
  /** True when legacy clickThrough was present; startup mode is intentionally not persisted. */
  clickThroughIgnored: boolean;
  /** P1 uses this value when repairing the V1 toggleInteraction setting. */
  toggleEditModeShortcut: string | null;
}>;

export class LayoutContractError extends Error {
  readonly code = "LAYOUT_CONTRACT_ERROR" as const;

  constructor(message: string) {
    super(message);
    this.name = "LayoutContractError";
  }
}

export const DEFAULT_PANEL_LOGICAL_SIZES: Readonly<
  Record<PanelId, Readonly<{ width: number; height: number }>>
> = {
  evidence: { width: 360, height: 420 },
  timers: { width: 300, height: 240 },
  bpm: { width: 280, height: 180 },
  controls: { width: 320, height: 160 },
};

export const MIN_EXPANDED_LOGICAL_SIZES: Readonly<
  Record<PanelId, Readonly<{ width: number; height: number }>>
> = {
  evidence: { width: 280, height: 180 },
  timers: { width: 240, height: 160 },
  bpm: { width: 220, height: 140 },
  controls: { width: 260, height: 120 },
};

const cloneRect = (rect: PhysicalRect): PhysicalRect => ({ ...rect });
const clonePanel = (panel: PanelLayout): PanelLayout => ({
  ...panel,
  bounds: cloneRect(panel.bounds),
  expandedBounds: cloneRect(panel.expandedBounds),
});

function requireFinite(value: number, name: string): number {
  if (!Number.isFinite(value)) throw new LayoutContractError(`${name} must be finite`);
  return value;
}

export function logicalToPhysical(value: number, dpi: number): number {
  requireFinite(value, "Logical value");
  requireFinite(dpi, "DPI");
  if (dpi <= 0) throw new LayoutContractError("DPI must be positive");
  const result = Math.round((value * dpi) / DPI_BASELINE);
  if (!Number.isSafeInteger(result))
    throw new LayoutContractError("Physical value is out of range");
  return result;
}

export function physicalToLogical(value: number, dpi: number): number {
  requireFinite(value, "Physical value");
  requireFinite(dpi, "DPI");
  if (dpi <= 0) throw new LayoutContractError("DPI must be positive");
  const result = (value * DPI_BASELINE) / dpi;
  if (!Number.isFinite(result)) throw new LayoutContractError("Logical value is out of range");
  return result;
}

function assertRect(rect: PhysicalRect, name: string): PhysicalRect {
  const parsed = physicalRectSchema.safeParse(rect);
  if (!parsed.success) throw new LayoutContractError(`${name} is not a valid physical rectangle`);
  return parsed.data;
}

function assertMonitor(monitor: MonitorContext): MonitorContext {
  const parsed = monitorContextSchema.safeParse(monitor);
  if (!parsed.success) throw new LayoutContractError("Monitor context is invalid");
  return parsed.data;
}

function intersection(
  rect: PhysicalRect,
  workArea: PhysicalRect,
): { width: number; height: number } {
  const right = Math.min(rect.x + rect.width, workArea.x + workArea.width);
  const bottom = Math.min(rect.y + rect.height, workArea.y + workArea.height);
  return {
    width: Math.max(0, right - Math.max(rect.x, workArea.x)),
    height: Math.max(0, bottom - Math.max(rect.y, workArea.y)),
  };
}

export function isRectOffScreen(rect: PhysicalRect, monitors: readonly MonitorContext[]): boolean {
  const safeRect = assertRect(rect, "Rectangle");
  const safeMonitors = monitors.map(assertMonitor);
  return !safeMonitors.some((monitor) => {
    const visible = intersection(safeRect, monitor.workArea);
    return visible.width >= MIN_VISIBLE_WIDTH && visible.height >= MIN_VISIBLE_HEIGHT;
  });
}

/** Clamp a valid rectangle while preserving a visible header-sized recovery region. */
export function clampPhysicalRect(
  rect: PhysicalRect,
  workArea: PhysicalRect,
  minimumVisible = { width: MIN_VISIBLE_WIDTH, height: MIN_VISIBLE_HEIGHT },
): PhysicalRect {
  const safeRect = assertRect(rect, "Rectangle");
  const safeWorkArea = assertRect(workArea, "Work area");
  const width = Math.min(safeRect.width, safeWorkArea.width);
  const height = Math.min(safeRect.height, safeWorkArea.height);
  const visibleWidth = Math.min(minimumVisible.width, width, safeWorkArea.width);
  const visibleHeight = Math.min(minimumVisible.height, height, safeWorkArea.height);
  const minX = safeWorkArea.x - width + visibleWidth;
  const maxX = safeWorkArea.x + safeWorkArea.width - visibleWidth;
  const minY = safeWorkArea.y - height + visibleHeight;
  const maxY = safeWorkArea.y + safeWorkArea.height - visibleHeight;
  return {
    x: Math.max(minX, Math.min(maxX, safeRect.x)),
    y: Math.max(minY, Math.min(maxY, safeRect.y)),
    width,
    height,
  };
}

function fitLogicalMinimum(rect: PhysicalRect, id: PanelId, monitor: MonitorContext): PhysicalRect {
  const minimum = MIN_EXPANDED_LOGICAL_SIZES[id];
  const minWidth = logicalToPhysical(minimum.width, monitor.dpi);
  const minHeight = logicalToPhysical(minimum.height, monitor.dpi);
  const width = Math.min(Math.max(rect.width, minWidth), monitor.workArea.width);
  const height = Math.min(Math.max(rect.height, minHeight), monitor.workArea.height);
  return clampPhysicalRect({ ...rect, width, height }, monitor.workArea);
}

function physicalDefaultSize(id: PanelId, dpi: number): { width: number; height: number } {
  const logical = DEFAULT_PANEL_LOGICAL_SIZES[id];
  return {
    width: logicalToPhysical(logical.width, dpi),
    height: logicalToPhysical(logical.height, dpi),
  };
}

function defaultRect(id: PanelId, monitor: MonitorContext): PhysicalRect {
  const size = physicalDefaultSize(id, monitor.dpi);
  const inset = logicalToPhysical(24, monitor.dpi);
  const right = monitor.workArea.x + monitor.workArea.width;
  const bottom = monitor.workArea.y + monitor.workArea.height;
  const raw: PhysicalRect = {
    x: id === "evidence" || id === "bpm" ? monitor.workArea.x + inset : right - inset - size.width,
    y:
      id === "evidence" || id === "timers"
        ? monitor.workArea.y + inset
        : bottom - inset - size.height,
    width: size.width,
    height: size.height,
  };
  return fitLogicalMinimum(clampPhysicalRect(raw, monitor.workArea), id, monitor);
}

export function createDefaultLayout(monitor: MonitorContext): LayoutDocumentV2 {
  const safeMonitor = assertMonitor(monitor);
  const panels = Object.fromEntries(
    panelIds.map((id, index) => {
      const bounds = defaultRect(id, safeMonitor);
      return [
        id,
        { id, visible: true, collapsed: false, bounds, expandedBounds: bounds, zIndex: index },
      ];
    }),
  ) as Record<PanelId, PanelLayout>;
  return {
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    monitor: {
      id: safeMonitor.id,
      workArea: cloneRect(safeMonitor.workArea),
      dpi: safeMonitor.dpi,
    },
    panels,
  };
}

function normalizePanel(panel: PanelLayout, monitor: MonitorContext): PanelLayout {
  const offScreen =
    isRectOffScreen(panel.bounds, [monitor]) || isRectOffScreen(panel.expandedBounds, [monitor]);
  if (offScreen) {
    const defaults = defaultRect(panel.id, monitor);
    return {
      ...clonePanel(panel),
      bounds: defaults,
      expandedBounds: defaults,
    };
  }
  const bounds = panel.collapsed
    ? clampPhysicalRect(panel.bounds, monitor.workArea)
    : fitLogicalMinimum(clampPhysicalRect(panel.bounds, monitor.workArea), panel.id, monitor);
  const expandedBounds = fitLogicalMinimum(
    clampPhysicalRect(panel.expandedBounds, monitor.workArea),
    panel.id,
    monitor,
  );
  return { ...clonePanel(panel), bounds, expandedBounds };
}

function normalizeParsedLayout(
  document: LayoutDocumentV2,
  monitor: MonitorContext,
): { document: LayoutDocumentV2; normalized: boolean } {
  const normalizedPanels = Object.fromEntries(
    panelIds.map((id) => [id, normalizePanel(document.panels[id], monitor)]),
  ) as Record<PanelId, PanelLayout>;
  const normalizedDocument: LayoutDocumentV2 = {
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    monitor: { id: monitor.id, workArea: cloneRect(monitor.workArea), dpi: monitor.dpi },
    panels: normalizedPanels,
  };
  const normalized = JSON.stringify(normalizedDocument) !== JSON.stringify(document);
  return { document: normalizedDocument, normalized };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizedLegacyShortcut(value: unknown): string {
  if (typeof value !== "string" || !value.trim())
    throw new LayoutContractError("Legacy shortcut is invalid");
  return value.trim().toUpperCase();
}

type LegacyMigration = Readonly<{
  document: LayoutDocumentV2;
  clickThroughIgnored: boolean;
  toggleEditModeShortcut: string | null;
}>;

/**
 * Migrate the V1 settings envelope without persisting its transient clickThrough mode.
 * Relevant malformed fields recover to defaults instead of leaking unchecked coordinates.
 */
export function migrateLegacyV1Layout(value: unknown, monitor: MonitorContext): LegacyMigration {
  const safeMonitor = assertMonitor(monitor);
  const root = record(value);
  if (!root) throw new LayoutContractError("Legacy settings must be an object");
  const settings = record(root.settings) ?? root;
  const overlay = record(settings.overlay) ?? record(root.overlay);
  const hotkeys = record(settings.hotkeys) ?? record(root.hotkeys);
  const defaults = createDefaultLayout(safeMonitor);
  let document = defaults;
  let clickThroughIgnored = false;
  let toggleEditModeShortcut: string | null = null;

  if (overlay) {
    if ("clickThrough" in overlay) {
      if (typeof overlay.clickThrough !== "boolean")
        throw new LayoutContractError("Legacy clickThrough is invalid");
      clickThroughIgnored = true;
    }
    if ("position" in overlay) {
      const position = record(overlay.position);
      if (!position || typeof position.x !== "number" || typeof position.y !== "number") {
        throw new LayoutContractError("Legacy overlay position is invalid");
      }
      requireFinite(position.x, "Legacy x");
      requireFinite(position.y, "Legacy y");
      const controls = defaults.panels.controls;
      const legacyBounds = clampPhysicalRect(
        { ...controls.bounds, x: Math.round(position.x), y: Math.round(position.y) },
        safeMonitor.workArea,
      );
      document = {
        ...defaults,
        panels: {
          ...defaults.panels,
          controls: { ...controls, bounds: legacyBounds, expandedBounds: legacyBounds },
        },
      };
    }
  }

  if (hotkeys && "toggleInteraction" in hotkeys) {
    const shortcut = normalizedLegacyShortcut(hotkeys.toggleInteraction);
    toggleEditModeShortcut =
      shortcut === RESCUE_SHORTCUT ? DEFAULT_TOGGLE_EDIT_MODE_SHORTCUT : shortcut;
  }
  return { document, clickThroughIgnored, toggleEditModeShortcut };
}

function futureVersion(value: unknown): boolean {
  const source = record(value);
  return typeof source?.schemaVersion === "number" && source.schemaVersion > LAYOUT_SCHEMA_VERSION;
}

export function readLayoutDocument(value: unknown, monitor: MonitorContext): LayoutReadResult {
  const safeMonitor = assertMonitor(monitor);
  if (value === null || value === undefined) {
    return {
      document: createDefaultLayout(safeMonitor),
      reason: "empty",
      migrated: false,
      recovered: false,
      clickThroughIgnored: false,
      toggleEditModeShortcut: null,
    };
  }
  if (futureVersion(value)) {
    return {
      document: createDefaultLayout(safeMonitor),
      reason: "future-schema",
      migrated: false,
      recovered: true,
      clickThroughIgnored: false,
      toggleEditModeShortcut: null,
    };
  }
  const parsed = layoutDocumentV2Schema.safeParse(value);
  if (parsed.success) {
    const normalized = normalizeParsedLayout(parsed.data, safeMonitor);
    return {
      document: normalized.document,
      reason: normalized.normalized ? "normalized" : "valid",
      migrated: false,
      recovered: false,
      clickThroughIgnored: false,
      toggleEditModeShortcut: null,
    };
  }
  const source = record(value);
  const version = source?.schemaVersion;
  if (version === 1 || source?.settings || source?.overlay) {
    try {
      const migrated = migrateLegacyV1Layout(value, safeMonitor);
      return {
        ...migrated,
        reason: "migrated",
        migrated: true,
        recovered: false,
      };
    } catch {
      // Fall through to the same safe result used for malformed V2 documents.
    }
  }
  return {
    document: createDefaultLayout(safeMonitor),
    reason: "corrupt",
    migrated: false,
    recovered: true,
    clickThroughIgnored: false,
    toggleEditModeShortcut: null,
  };
}

const physicalPointSchema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();

/** Safe point hit-test used by renderer tests; gameplay mode always returns no panel. */
export function hitTestPanel(point: unknown, document: unknown, mode: unknown): PanelId | null {
  if (mode !== "edit") return null;
  const parsedPoint = physicalPointSchema.safeParse(point);
  const parsedDocument = layoutDocumentV2Schema.safeParse(document);
  if (!parsedPoint.success || !parsedDocument.success) return null;
  return (
    [...panelIds]
      .sort((a, b) => parsedDocument.data.panels[b].zIndex - parsedDocument.data.panels[a].zIndex)
      .find((id) => {
        const panel = parsedDocument.data.panels[id];
        if (!panel.visible) return false;
        const { x, y } = parsedPoint.data;
        return (
          x >= panel.bounds.x &&
          x < panel.bounds.x + panel.bounds.width &&
          y >= panel.bounds.y &&
          y < panel.bounds.y + panel.bounds.height
        );
      }) ?? null
  );
}
