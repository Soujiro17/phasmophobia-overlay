import { describe, expect, it } from "vitest";
import {
  DEFAULT_VISUAL_THRESHOLD,
  HARNESS_SCALES,
  HARNESS_VIEWPORTS,
  assertGoldenScreenshot,
  compareScreenshots,
  passesVisualThreshold,
  type GoldenScreenshotStore,
  type RgbaScreenshot,
} from "../../apps/desktop/src/test-harness/index.ts";

const screenshot = (pixels: number[], width = 2, height = 1): RgbaScreenshot => ({
  width,
  height,
  pixels: new Uint8Array(pixels),
});

describe("S12 golden screenshot contract", () => {
  it("defines all required visual states across viewport and scale matrices", () => {
    const states = [
      "journal-en",
      "journal-es",
      "hud",
      "evidence-states",
      "ghost-collapsed",
      "ghost-expanded",
      "no-candidates",
      "one-candidate",
      "many-candidates",
      "timer-running",
      "timer-completed",
      "bpm",
      "map",
      "settings",
    ];
    expect(states).toHaveLength(14);
    expect(HARNESS_VIEWPORTS).toHaveLength(3);
    expect(HARNESS_SCALES).toEqual([1, 1.25, 1.5]);
    expect(
      states.flatMap((state) => HARNESS_VIEWPORTS.map((viewport) => `${state}-${viewport.name}`)),
    ).toHaveLength(42);
  });

  it("calculates deterministic RGBA diffs and enforces the declared threshold", () => {
    const expected = screenshot([0, 0, 0, 255, 255, 255, 255, 255]);
    const same = compareScreenshots(expected, screenshot([0, 0, 0, 255, 255, 255, 255, 255]));
    expect(same).toEqual({
      differentPixels: 0,
      totalPixels: 2,
      differentRatio: 0,
      meanAbsoluteError: 0,
    });
    const changed = compareScreenshots(expected, screenshot([0, 0, 0, 255, 255, 255, 255, 0]));
    expect(changed.differentPixels).toBe(1);
    expect(passesVisualThreshold(changed, DEFAULT_VISUAL_THRESHOLD)).toBe(false);
    expect(() => compareScreenshots(expected, screenshot([0, 0, 0, 255], 1, 1))).toThrow(
      "dimensions differ",
    );
  });

  it("requires explicit baseline updates and records capture status", async () => {
    const values = new Map<string, RgbaScreenshot>();
    const store: GoldenScreenshotStore = {
      read: async (name) => values.get(name) ?? null,
      write: async (name, value) => {
        values.set(name, value);
      },
    };
    const image = screenshot([10, 20, 30, 255, 10, 20, 30, 255]);
    await expect(
      assertGoldenScreenshot("journal-en", image, store, { update: false }),
    ).rejects.toThrow("update-visual-baselines");
    await assertGoldenScreenshot("journal-en", image, store, { update: true });
    await expect(
      assertGoldenScreenshot("journal-en", image, store, { update: false }),
    ).resolves.toMatchObject({
      differentPixels: 0,
    });
  });
});
