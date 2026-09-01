import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const config = JSON.parse(
  readFileSync(resolve(process.cwd(), "apps/desktop/src-tauri/tauri.conf.json"), "utf8"),
) as {
  app: { windows: Array<Record<string, unknown>> };
};

describe("FPS-A01 release native window contract", () => {
  it("declares exactly one hidden controller and seven bounded panel windows", () => {
    const windows = config.app.windows;
    expect(windows.map((window) => window.label)).toEqual([
      "main",
      "panel-evidence",
      "panel-timer-hunt",
      "panel-timer-incense",
      "panel-timer-cooldown",
      "panel-bpm",
      "panel-controls",
      "panel-maps",
    ]);
    expect(windows[0]).toMatchObject({
      label: "main",
      visible: false,
      width: 1,
      height: 1,
      skipTaskbar: true,
    });
    for (const panel of windows.slice(1)) {
      expect(panel).toMatchObject({
        visible: false,
        alwaysOnTop: true,
        decorations: false,
        transparent: true,
        resizable: false,
        skipTaskbar: true,
        shadow: false,
      });
      expect(Number(panel.width)).toBeGreaterThan(0);
      expect(Number(panel.height)).toBeGreaterThan(0);
      expect(String(panel.url)).toMatch(/^index\.html\?panel=(evidence|timer-hunt|timer-incense|timer-cooldown|bpm|controls|maps)$/);
    }
  });
});
