import { describe, expect, it } from "vitest";
import { footstepIntervalMs } from "@phasmo/ui";

describe("local footstep BPM scheduling", () => {
  it("converts BPM to the interval between samples", () => {
    expect(footstepIntervalMs(120)).toBe(500);
    expect(footstepIntervalMs(60)).toBe(1000);
    expect(footstepIntervalMs(180)).toBeCloseTo(333.333, 2);
  });

  it("rejects invalid BPM values", () => {
    expect(() => footstepIntervalMs(0)).toThrow("BPM must be positive");
    expect(() => footstepIntervalMs(Number.NaN)).toThrow("BPM must be positive");
  });
});
