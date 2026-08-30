import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  hitTestPanel,
  physicalRectSchema,
  panelIds,
  type LayoutDocumentV2,
} from "../../packages/domain/src/layout.ts";

const root = resolve(process.cwd());
const nativeSource = readFileSync(resolve(root, "apps/desktop/src-tauri/src/main.rs"), "utf8");
const nativeConfig = JSON.parse(
  readFileSync(resolve(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"),
) as {
  app: {
    windows: Array<{
      label: string;
      width: number;
      height: number;
      visible: boolean;
      focus: boolean;
      transparent: boolean;
      decorations: boolean;
      alwaysOnTop: boolean;
      skipTaskbar: boolean;
      shadow: boolean;
    }>;
  };
};

const panelLabels = panelIds.map((id) => `panel-${id}`);
const stableCommands = [
  "panel_create",
  "panel_show",
  "panel_hide",
  "panel_destroy",
  "panel_set_bounds",
  "panel_set_interactive",
  "panel_set_always_on_top",
  "panel_focus",
  "panel_start_dragging",
  "panel_get_monitors",
  "panel_layout_read",
  "panel_layout_write",
  "panel_layout_reset",
] as const;

describe("native multi-panel window manager contract (deterministic)", () => {
  it("declares exactly four panel labels and keeps main hidden/non-interactive", () => {
    expect(panelLabels).toEqual(["panel-evidence", "panel-timers", "panel-bpm", "panel-controls"]);
    expect(nativeConfig.app.windows).toHaveLength(1);
    expect(nativeConfig.app.windows[0]).toMatchObject({
      label: "main",
      width: 1,
      height: 1,
      visible: false,
      focus: false,
    });
    expect(nativeSource).toContain("create_panel_window(app.handle(), id, bounds)?");
    expect(nativeSource).toContain("window.show().map_err");
    expect(nativeSource).toContain('WebviewUrl::App(format!("index.html?panel={}"');
    expect(nativeSource).toContain(".transparent(true)");
    expect(nativeSource).toContain(".decorations(false)");
    expect(nativeSource).toContain(".always_on_top(true)");
    expect(nativeSource).toContain(".skip_taskbar(true)");
    expect(nativeSource).toContain(".shadow(false)");
  });

  it("registers every panel-qualified command and no compact overlay lifecycle", () => {
    for (const command of stableCommands) {
      expect(nativeSource).toContain(command);
    }
    expect(nativeSource).toContain(
      'const INTERACTION_RESCUE_EVENT: &str = "overlay-interaction-rescue"',
    );
    expect(nativeSource).toContain('const INTERACTION_RESCUE_SHORTCUT: &str = "ctrl+shift+i"');
    expect(nativeSource).not.toContain("overlay_show");
    expect(nativeSource).not.toContain("overlay_set_click_through");
    expect(nativeSource).toContain("set_ignore_cursor_events(!interactive)");
  });

  it("proves edit-only panel hit regions and empty/gameplay forwarding", () => {
    const rect = (x: number, y: number, width: number, height: number) => ({
      x,
      y,
      width,
      height,
    });
    const panel = (
      id: (typeof panelIds)[number],
      bounds: ReturnType<typeof rect>,
      zIndex: number,
    ) => ({
      id,
      visible: true,
      collapsed: false,
      bounds,
      expandedBounds: bounds,
      zIndex,
    });
    const document: LayoutDocumentV2 = {
      schemaVersion: 2,
      monitor: { id: "primary", workArea: rect(0, 0, 1920, 1080), dpi: 96 },
      panels: {
        evidence: panel("evidence", rect(24, 24, 360, 420), 0),
        timers: panel("timers", rect(1596, 24, 300, 240), 1),
        bpm: panel("bpm", rect(24, 876, 280, 180), 2),
        controls: panel("controls", rect(1576, 896, 320, 160), 3),
      },
    };
    expect(physicalRectSchema.safeParse(document.monitor.workArea).success).toBe(true);
    expect(hitTestPanel({ x: 100, y: 100 }, document, "edit")).toBe("evidence");
    expect(hitTestPanel({ x: 900, y: 500 }, document, "edit")).toBeNull();
    expect(hitTestPanel({ x: 100, y: 100 }, document, "gameplay")).toBeNull();
  });

  it("keeps physical geometry validation ahead of native calls", () => {
    expect(nativeSource).toContain("if !x.is_finite() || !y.is_finite()");
    expect(nativeSource).toContain("x.fract() != 0.0");
    expect(nativeSource).toContain("MAX_VIRTUAL_COORDINATE");
    expect(nativeSource).toContain("panel coordinates are outside the virtual-screen range");
    expect(nativeSource).toContain("validate_physical_rect(x, y, width, height)?");
    expect(nativeSource).toContain("PhysicalSize::new(bounds.width, bounds.height)");
    expect(nativeSource).toContain("PhysicalPosition::new(bounds.x, bounds.y)");
  });

  it("exposes monitors/DPI and rescue as app-wide native seams", () => {
    expect(nativeSource).toContain("monitor.scale_factor() * DPI_BASELINE");
    expect(nativeSource).toContain("monitor.work_area()");
    expect(nativeSource).toContain("let _ = window.set_ignore_cursor_events(false);");
    expect(nativeSource).toContain("let _ = app.emit(INTERACTION_RESCUE_EVENT, ());");
    expect(nativeSource).toContain("ShortcutState::Released");
    expect(nativeSource).toContain("if *pressed");
  });
});
