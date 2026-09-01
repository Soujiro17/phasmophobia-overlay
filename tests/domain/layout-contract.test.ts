import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOGGLE_EDIT_MODE_SHORTCUT,
  DPI_BASELINE,
  LAYOUT_SCHEMA_VERSION,
  RESCUE_SHORTCUT,
  clampPhysicalRect,
  clampPanelHeight,
  clampPanelVerticalBounds,
  createDefaultLayout,
  getPanelRecoveryTarget,
  getPanelResizeConstraints,
  hasRecoverableHiddenPanels,
  hitTestPanel,
  isRectOffScreen,
  layoutDocumentV2Schema,
  logicalToPhysical,
  migrateLegacyV1Layout,
  monitorContextSchema,
  panelIds,
  physicalRectSchema,
  readLayoutDocument,
  recoverHiddenPanels,
  type MonitorContext,
} from "@phasmo/domain";

const monitor: MonitorContext = {
  id: "DISPLAY\\PRIMARY",
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  dpi: DPI_BASELINE,
};

describe("full-screen panel layout contract", () => {
  it("creates seven panels with timers centered horizontally at the top", () => {
    const layout = createDefaultLayout(monitor);
    expect(Object.keys(layout.panels)).toEqual([
      "evidence",
      "timer-hunt",
      "timer-incense",
      "timer-cooldown",
      "bpm",
      "controls",
      "maps",
    ]);
    expect(layout.panels.evidence.bounds).toEqual({ x: 24, y: 24, width: 1600, height: 820 });
    expect(layout.panels["timer-hunt"].bounds).toEqual({ x: 500, y: 24, width: 300, height: 240 });
    expect(layout.panels["timer-incense"].bounds).toEqual({
      x: 810,
      y: 24,
      width: 300,
      height: 240,
    });
    expect(layout.panels["timer-cooldown"].bounds).toEqual({
      x: 1120,
      y: 24,
      width: 300,
      height: 240,
    });
    expect(layout.panels.bpm.bounds).toEqual({ x: 24, y: 656, width: 500, height: 360 });
    expect(layout.panels.controls.bounds).toEqual({ x: 1576, y: 856, width: 320, height: 160 });
    expect(layout.panels.maps.bounds).toEqual({ x: 896, y: 296, width: 1000, height: 720 });
    expect(layout.schemaVersion).toBe(LAYOUT_SCHEMA_VERSION);
  });

  it("converts logical CSS dimensions at 100, 125, and 150 percent DPI", () => {
    expect(logicalToPhysical(24, 96)).toBe(24);
    expect(logicalToPhysical(360, 120)).toBe(450);
    expect(logicalToPhysical(280, 144)).toBe(420);
    expect(() => logicalToPhysical(Number.NaN, 96)).toThrow("finite");
    expect(() => logicalToPhysical(10, Number.POSITIVE_INFINITY)).toThrow("finite");
  });

  it("accepts negative virtual-screen coordinates and clamps to work area visibility", () => {
    const secondary: MonitorContext = {
      id: "DISPLAY\\SECONDARY",
      workArea: { x: -1600, y: -200, width: 1600, height: 1160 },
      dpi: 120,
    };
    expect(monitorContextSchema.parse(secondary)).toEqual(secondary);
    const clamped = clampPhysicalRect(
      { x: -10_000, y: -10_000, width: 400, height: 300 },
      secondary.workArea,
    );
    expect(clamped.x).toBe(-1952);
    expect(clamped.y).toBe(-468);
    expect(isRectOffScreen({ x: 100, y: 100, width: 100, height: 100 }, [secondary])).toBe(true);
    expect(isRectOffScreen(clamped, [secondary])).toBe(false);
  });

  it("rejects non-finite, non-integer, negative, zero, and oversized rectangles", () => {
    for (const invalid of [
      { x: 0, y: 0, width: 0, height: 10 },
      { x: 0, y: 0, width: -1, height: 10 },
      { x: 0.5, y: 0, width: 10, height: 10 },
      { x: Number.NaN, y: 0, width: 10, height: 10 },
      { x: 0, y: Number.POSITIVE_INFINITY, width: 10, height: 10 },
      { x: 0, y: 0, width: 10_000_001, height: 10 },
    ]) {
      expect(physicalRectSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("normalizes off-screen and too-small monitor layouts without exposing bad bounds", () => {
    const tiny: MonitorContext = {
      id: "DISPLAY\\TINY",
      workArea: { x: -20, y: -10, width: 160, height: 100 },
      dpi: 96,
    };
    const source = createDefaultLayout(monitor);
    const result = readLayoutDocument(
      {
        ...source,
        monitor: { id: "DISPLAY\\OLD", workArea: monitor.workArea, dpi: 96 },
        panels: {
          ...source.panels,
          evidence: {
            ...source.panels.evidence,
            bounds: { x: 100_000, y: 100_000, width: 1_000, height: 1_000 },
          },
        },
      },
      tiny,
    );
    expect(result.reason).toBe("normalized");
    expect(result.document.panels.evidence.bounds).toEqual({
      x: 4,
      y: 14,
      width: 160,
      height: 52,
    });
    for (const panel of Object.values(result.document.panels)) {
      expect(panel.bounds.x).toBeGreaterThanOrEqual(tiny.workArea.x - panel.bounds.width + 1);
      expect(panel.bounds.y).toBeGreaterThanOrEqual(tiny.workArea.y - panel.bounds.height + 1);
      expect(panel.bounds.width).toBeLessThanOrEqual(tiny.workArea.width);
      expect(panel.bounds.height).toBeLessThanOrEqual(tiny.workArea.height);
    }
  });

  it("preserves a panel saved on a connected secondary monitor", () => {
    const secondary: MonitorContext = {
      id: "DISPLAY\\SECONDARY",
      workArea: { x: 1920, y: 0, width: 1920, height: 1080 },
      dpi: DPI_BASELINE,
    };
    const source = createDefaultLayout(monitor);
    source.panels.controls = {
      ...source.panels.controls,
      bounds: { x: 2000, y: 100, width: 480, height: 240 },
      expandedBounds: { x: 2000, y: 100, width: 480, height: 240 },
    };

    const result = readLayoutDocument(source, monitor, [monitor, secondary]);

    expect(result.document.panels.controls.bounds).toEqual({
      x: 2000,
      y: 100,
      width: 480,
      height: 240,
    });
    expect(result.document.panels.controls.expandedBounds).toEqual({
      x: 2000,
      y: 100,
      width: 480,
      height: 240,
    });
  });

  it("keeps persisted collapsed panels tall enough to show their header", () => {
    const source = createDefaultLayout(monitor);
    source.panels.evidence = {
      ...source.panels.evidence,
      collapsed: true,
      bounds: { ...source.panels.evidence.bounds, height: 32 },
    };

    const result = readLayoutDocument(source, monitor);

    expect(result.document.panels.evidence.bounds.height).toBe(64);
    expect(result.document.panels.evidence.bounds.width).toBe(320);
  });

  it("recreates the new minimum-size panel set for an older persisted layout version", () => {
    const source = createDefaultLayout(monitor);
    const result = readLayoutDocument({ ...source, schemaVersion: 2 }, monitor);
    expect(result.reason).toBe("corrupt");
    expect(result.recovered).toBe(true);
    expect(result.document).toEqual(createDefaultLayout(monitor));
  });

  it("strictly rejects wrong panel IDs, missing panels, and unknown fields", () => {
    const layout = createDefaultLayout(monitor);
    expect(layoutDocumentV2Schema.safeParse({ ...layout, unexpected: true }).success).toBe(false);
    expect(
      layoutDocumentV2Schema.safeParse({
        ...layout,
        panels: { ...layout.panels, evidence: { ...layout.panels.evidence, id: "timer-hunt" } },
      }).success,
    ).toBe(false);
    expect(
      layoutDocumentV2Schema.safeParse({
        ...layout,
        panels: { ...layout.panels, controls: undefined },
      }).success,
    ).toBe(false);
  });

  it("migrates the V1 compact origin to controls and ignores clickThrough for startup", () => {
    const result = readLayoutDocument(
      {
        schemaVersion: 1,
        settings: {
          overlay: { position: { x: -12.6, y: 44.2 }, clickThrough: true },
          hotkeys: { toggleInteraction: RESCUE_SHORTCUT },
        },
      },
      monitor,
    );
    expect(result.reason).toBe("migrated");
    expect(result.migrated).toBe(true);
    expect(result.clickThroughIgnored).toBe(true);
    expect(result.document.panels.controls.bounds.x).toBe(-13);
    expect(result.document.panels.controls.bounds.y).toBe(44);
    expect(result.document.panels.evidence.bounds.x).toBe(24);
    expect(result.toggleEditModeShortcut).toBe(DEFAULT_TOGGLE_EDIT_MODE_SHORTCUT);
    expect(JSON.stringify(result.document)).not.toContain("clickThrough");
  });

  it("preserves a non-reserved legacy shortcut and safely falls back on malformed/future input", () => {
    const migrated = migrateLegacyV1Layout(
      { settings: { hotkeys: { toggleInteraction: " alt+o " } } },
      monitor,
    );
    expect(migrated.toggleEditModeShortcut).toBe("ALT+O");

    expect(readLayoutDocument({ schemaVersion: 5, panels: {} }, monitor).reason).toBe(
      "future-schema",
    );
    const corrupt = readLayoutDocument(
      { schemaVersion: 1, settings: { overlay: { position: { x: Number.NaN, y: 0 } } } },
      monitor,
    );
    expect(corrupt.reason).toBe("corrupt");
    expect(corrupt.recovered).toBe(true);
    expect(corrupt.document).toEqual(createDefaultLayout(monitor));
  });

  it("hit-tests only visible panels in edit mode and never blocks gameplay mode", () => {
    const layout = createDefaultLayout(monitor);
    expect(hitTestPanel({ x: 25, y: 25 }, layout, "edit")).toBe("evidence");
    expect(hitTestPanel({ x: 1910, y: 500 }, layout, "edit")).toBeNull();
    expect(hitTestPanel({ x: 25, y: 25 }, layout, "gameplay")).toBeNull();
    const hidden = {
      ...layout,
      panels: { ...layout.panels, evidence: { ...layout.panels.evidence, visible: false } },
    };
    expect(hitTestPanel({ x: 25, y: 25 }, hidden, "edit")).toBeNull();
    expect(hitTestPanel({ x: Number.NaN, y: 25 }, layout, "edit")).toBeNull();
  });

  it("keeps vertical resize constrained while preserving horizontal geometry", () => {
    const bounds = { x: 180, y: 100, width: 300, height: 240 };
    const limits = getPanelResizeConstraints("timer-hunt", monitor);
    expect(limits.minHeight).toBe(240);
    expect(limits.maxHeight).toBe(992);
    expect(clampPanelHeight("timer-hunt", 1, monitor)).toBe(240);
    expect(clampPanelHeight("timer-hunt", 5000, monitor)).toBe(992);
    expect(clampPanelVerticalBounds("timer-hunt", bounds, 500, monitor)).toEqual({
      ...bounds,
      height: 500,
    });
    expect(clampPanelVerticalBounds("timer-hunt", bounds, 5000, monitor)).toMatchObject({
      x: 180,
      width: 300,
      height: 992,
      y: 24,
    });
  });

  it("recovers all-hidden layouts deterministically through controls first", () => {
    const layout = createDefaultLayout(monitor);
    const hidden = {
      ...layout,
      panels: Object.fromEntries(
        panelIds.map((id) => [id, { ...layout.panels[id], visible: false }]),
      ) as typeof layout.panels,
    };
    expect(hasRecoverableHiddenPanels(hidden)).toBe(true);
    expect(getPanelRecoveryTarget(hidden)).toBe("controls");
    const first = recoverHiddenPanels(hidden, 1);
    expect(first.action).toBe("show-controls");
    expect(first.shownPanelIds).toEqual(["controls"]);
    expect(first.document.panels.controls.visible).toBe(true);
    expect(first.document.panels.evidence.visible).toBe(false);
    const second = recoverHiddenPanels(hidden, 2);
    expect(second.action).toBe("show-all");
    expect(second.shownPanelIds).toEqual([
      "evidence",
      "timer-hunt",
      "timer-incense",
      "timer-cooldown",
      "bpm",
      "controls",
      "maps",
    ]);
    expect(Object.values(second.document.panels).every((panel) => panel.visible)).toBe(true);
  });
});
