import { describe, expect, it } from "vitest";
import {
  DomainValidationError,
  assertNever,
  appSettingsSchema,
  bpmMeasurementSchema,
  contentVersionSchema,
  cycleEvidenceState,
  difficultySchema,
  evidenceSchema,
  gameMechanicsSchema,
  ghostSchema,
  ghostSpeedSchema,
  huntSanitySchema,
  investigationSchema,
  mapSchema,
  overlaySettingsSchema,
  parseDomain,
  timerSchema,
} from "@phasmo/domain";

const localized = { en: "Text", es: "Texto" };
const evidence = { id: "dots", name: localized, kind: "standard" as const };
const speed = { base: 1.7, min: 1.4, max: 2.0 };
const sanity = { min: 0, max: 50 };

const ghost = {
  id: "spirit",
  name: localized,
  evidenceIds: ["dots"],
  speed,
  huntSanity: sanity,
  abilities: [],
  behaviors: [],
  tells: [],
  confirmationTests: [{ kind: "confirmation" as const, id: "spirit-box", description: localized }],
  eliminationTests: [{ kind: "elimination" as const, id: "no-freezing", description: localized }],
  tips: [localized],
};

const difficulty = {
  mode: "professional" as const,
  evidenceCount: 3,
  forcedEvidenceIds: [],
  specialEvidenceIds: [],
  zeroEvidence: false,
};

const settings = {
  schemaVersion: 1 as const,
  locale: "en" as const,
  theme: "dark" as const,
  overlay: {
    opacity: 0.9,
    scale: 1,
    position: { x: 10, y: 20 },
    clickThrough: false,
  },
  hotkeys: {
    toggleOverlay: "F8",
    toggleInteraction: "F9",
    hideEvidence: "CTRL+ALT+1",
    hideTimerHunt: "CTRL+ALT+2",
    hideTimerIncense: "CTRL+ALT+3",
    hideTimerCooldown: "CTRL+ALT+4",
    hideBpm: "CTRL+ALT+5",
    hideControls: "CTRL+ALT+6",
    hideMaps: "CTRL+ALT+7",
    startHunt: "F10",
    stopHunt: "SHIFT+F10",
    resetHunt: "CTRL+F10",
    startIncense: "F11",
    stopIncense: "SHIFT+F11",
    resetIncense: "CTRL+F11",
    startCooldown: "F12",
    stopCooldown: "SHIFT+F12",
    resetCooldown: "CTRL+F12",
    startBpm: "F7",
    bpmTap: "SHIFT+F7",
    stopBpm: "CTRL+F7",
    resetBpm: "ALT+F7",
  },
  audio: { volume: 0.8, footsteps: "wood" as const, muted: false, timerAudio: true },
  timers: { autoCooldown: true },
  bpmPrecision: 0.01,
  selectedMapId: null,
  displayMode: "windowed" as const,
};

describe("domain runtime boundaries", () => {
  it("accepts the complete foundation model vocabulary", () => {
    expect(parseDomain(evidenceSchema, evidence, "Evidence")).toEqual(evidence);
    expect(parseDomain(ghostSpeedSchema, speed, "GhostSpeed")).toEqual(speed);
    expect(parseDomain(huntSanitySchema, sanity, "HuntSanity")).toEqual(sanity);
    expect(
      parseDomain(
        huntSanitySchema,
        { min: 0, max: 50, special: { min: 10, max: 30 } },
        "HuntSanity",
      ),
    ).toBeDefined();
    expect(parseDomain(ghostSchema, ghost, "Ghost")).toEqual(ghost);
    expect(parseDomain(difficultySchema, difficulty, "Difficulty")).toEqual(difficulty);
    expect(
      parseDomain(
        investigationSchema,
        {
          locale: "en",
          evidence: { dots: "unknown" },
          difficulty,
          observations: [],
          selectedGhostId: null,
        },
        "Investigation",
      ),
    ).toBeDefined();
    expect(
      parseDomain(
        mapSchema,
        {
          id: "bleasdale",
          name: localized,
          size: "medium",
          floors: [
            {
              id: "ground",
              name: localized,
              imageAssetId: "bleasdale-ground",
              width: 100,
              height: 100,
            },
          ],
          markers: [],
        },
        "Map",
      ),
    ).toBeDefined();
    expect(
      parseDomain(
        timerSchema,
        {
          id: "hunt",
          kind: "hunt",
          status: "idle",
          startedAt: null,
          pausedAt: null,
          durationMs: 120000,
        },
        "Timer",
      ),
    ).toBeDefined();
    expect(
      parseDomain(
        bpmMeasurementSchema,
        {
          timestamps: [0, 500],
          bpm: 120,
          metersPerSecond: 1.7,
          precision: 0.01,
          calibrationOffset: 0,
        },
        "BpmMeasurement",
      ),
    ).toBeDefined();
    expect(parseDomain(overlaySettingsSchema, settings.overlay, "OverlaySettings")).toEqual(
      settings.overlay,
    );
    expect(parseDomain(appSettingsSchema, settings, "AppSettings")).toEqual(settings);
    expect(
      parseDomain(
        contentVersionSchema,
        {
          schemaVersion: 1,
          sourceVersion: "source-1",
          extractedAt: "2026-08-29T12:00:00Z",
          payloadSha256: "a".repeat(64),
        },
        "ContentVersion",
      ),
    ).toBeDefined();
    expect(
      parseDomain(
        gameMechanicsSchema,
        {
          evidenceLimit: 3,
          huntSanityRange: sanity,
          speedUnit: "m/s",
          evidenceCountByDifficulty: {
            amateur: 3,
            intermediate: 3,
            professional: 3,
            nightmare: 2,
            insanity: 0,
          },
          timerReference: {
            incenseMs: { normal: 90_000, demon: 60_000, spirit: 180_000 },
            cooldownMs: { normal: 25_000, demon: 20_000 },
            huntMs: {
              amateur: { small: 25_000, medium: 30_000, large: 35_000 },
              intermediate: { small: 35_000, medium: 40_000, large: 45_000 },
              professional: { small: 50_000, medium: 60_000, large: 70_000 },
              nightmare: { small: 50_000, medium: 60_000, large: 70_000 },
              insanity: { small: 50_000, medium: 60_000, large: 70_000 },
            },
          },
          bpmReference: {
            referenceSpeedMps: 1.7,
            referenceBpm: 120,
            strideMeters: 0.85,
            precision: 0.01,
          },
        },
        "GameMechanics",
      ),
    ).toBeDefined();
  });

  it("rejects malformed input with a typed error and no unknown keys", () => {
    expect(() =>
      parseDomain(evidenceSchema, { ...evidence, unexpected: true }, "Evidence"),
    ).toThrow(DomainValidationError);
    expect(() => parseDomain(ghostSpeedSchema, { ...speed, min: 3 }, "GhostSpeed")).toThrow(
      "less than or equal",
    );
    expect(() => parseDomain(huntSanitySchema, { min: 80, max: 20 }, "HuntSanity")).toThrow(
      DomainValidationError,
    );
    expect(() =>
      parseDomain(ghostSchema, { ...ghost, evidenceIds: ["dots", "dots"] }, "Ghost"),
    ).toThrow("IDs must be unique");
    const validTimer = {
      id: "hunt",
      kind: "hunt" as const,
      status: "idle" as const,
      startedAt: null,
      pausedAt: null,
      durationMs: 120000,
    };
    expect(() => parseDomain(timerSchema, { ...validTimer, status: "running" }, "Timer")).toThrow(
      "need startedAt",
    );
    expect(() => parseDomain(timerSchema, { ...validTimer, pausedAt: 10 }, "Timer")).toThrow(
      "Only paused timers",
    );
    expect(() =>
      parseDomain(appSettingsSchema, { ...settings, schemaVersion: 2 }, "AppSettings"),
    ).toThrow(DomainValidationError);
    expect(() =>
      parseDomain(
        appSettingsSchema,
        { ...settings, hotkeys: { ...settings.hotkeys, resetBpm: "F8" } },
        "AppSettings",
      ),
    ).toThrow("Hotkeys must not be duplicated");
  });

  it("keeps evidence transitions exhaustive and deterministic", () => {
    expect(cycleEvidenceState("unknown")).toBe("confirmed");
    expect(cycleEvidenceState("confirmed")).toBe("rejected");
    expect(cycleEvidenceState("rejected")).toBe("unknown");
    expect(() => cycleEvidenceState("invalid" as never)).toThrow("Unhandled domain value");
    expect(() => assertNever("invalid" as never)).toThrow("Unhandled domain value");
  });
});
