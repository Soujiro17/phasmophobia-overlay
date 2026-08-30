export type RgbaScreenshot = Readonly<{
  width: number;
  height: number;
  pixels: Uint8Array;
}>;

export type ScreenshotDiff = Readonly<{
  differentPixels: number;
  totalPixels: number;
  differentRatio: number;
  meanAbsoluteError: number;
}>;

export type VisualThreshold = Readonly<{
  maxDifferentRatio: number;
  maxMeanAbsoluteError: number;
}>;

export const DEFAULT_VISUAL_THRESHOLD: VisualThreshold = {
  maxDifferentRatio: 0.001,
  maxMeanAbsoluteError: 0.5,
};

export interface GoldenScreenshotStore {
  read(name: string): Promise<RgbaScreenshot | null>;
  write(name: string, screenshot: RgbaScreenshot): Promise<void>;
}

export function compareScreenshots(
  expected: RgbaScreenshot,
  actual: RgbaScreenshot,
): ScreenshotDiff {
  if (expected.width !== actual.width || expected.height !== actual.height) {
    throw new Error(
      `Screenshot dimensions differ: expected ${expected.width}x${expected.height}, actual ${actual.width}x${actual.height}`,
    );
  }
  if (expected.pixels.length !== actual.pixels.length || expected.pixels.length % 4 !== 0) {
    throw new Error("Screenshot pixels must be equal-length RGBA data");
  }
  let differentPixels = 0;
  let error = 0;
  for (let index = 0; index < expected.pixels.length; index += 4) {
    let pixelError = 0;
    for (let channel = 0; channel < 4; channel += 1)
      pixelError += Math.abs(expected.pixels[index + channel]! - actual.pixels[index + channel]!);
    error += pixelError / 4;
    if (pixelError > 0) differentPixels += 1;
  }
  const totalPixels = expected.pixels.length / 4;
  return {
    differentPixels,
    totalPixels,
    differentRatio: differentPixels / totalPixels,
    meanAbsoluteError: error / totalPixels,
  };
}

export function passesVisualThreshold(
  diff: ScreenshotDiff,
  threshold: VisualThreshold = DEFAULT_VISUAL_THRESHOLD,
): boolean {
  return (
    diff.differentRatio <= threshold.maxDifferentRatio &&
    diff.meanAbsoluteError <= threshold.maxMeanAbsoluteError
  );
}

export async function assertGoldenScreenshot(
  name: string,
  actual: RgbaScreenshot,
  store: GoldenScreenshotStore,
  options: {
    update: boolean;
    threshold?: VisualThreshold;
  },
): Promise<ScreenshotDiff> {
  const expected = await store.read(name);
  if (!expected) {
    if (options.update) {
      await store.write(name, actual);
      return {
        differentPixels: 0,
        totalPixels: actual.pixels.length / 4,
        differentRatio: 0,
        meanAbsoluteError: 0,
      };
    }
    throw new Error(
      `Missing golden screenshot: ${name}; pass --update-visual-baselines explicitly`,
    );
  }
  const diff = compareScreenshots(expected, actual);
  if (!passesVisualThreshold(diff, options.threshold)) {
    throw new Error(`Visual regression for ${name}: ${JSON.stringify(diff)}`);
  }
  return diff;
}
