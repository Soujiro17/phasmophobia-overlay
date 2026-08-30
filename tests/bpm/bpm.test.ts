import { describe, expect, it } from "vitest";
import {
  AudioBpmAnalyzer,
  BpmAnalysisError,
  BpmAudioSession,
  BpmCalculator,
  GhostSpeedAudioPlayer,
  SPEED_MODIFIERS,
  applySpeedModifier,
  bpmToSpeed,
  classifySpeed,
  createFixtureAudioSourceAdapter,
  createFixtureAudioOutputAdapter,
  createMeasurement,
  speedToBpm,
  speedVariants,
  synthesizeFootstepCue,
  type AudioFrame,
  type AudioSourceHandle,
  type Clock,
} from "@phasmo/bpm";

class FixtureClock implements Clock {
  value = 0;
  now(): number {
    return this.value;
  }
  advance(ms: number): void {
    this.value += ms;
  }
}

function errorCode(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    return (error as BpmAnalysisError).code;
  }
  return "none";
}

describe("S6 BPM conversion and speed rules", () => {
  it("[TR-373][TR-374][TR-375][TR-388][TR-389] converts in both directions with finite roundtrip", () => {
    for (const speed of [0.25, 0.5, 1, 1.7, 2.55, 4]) {
      const bpm = speedToBpm(speed);
      expect(Number.isNaN(bpm)).toBe(false);
      expect(bpmToSpeed(bpm)).toBeCloseTo(speed, 10);
    }
  });

  it("[TR-376][TR-377] applies every modifier and classifies boundaries deterministically", () => {
    expect(SPEED_MODIFIERS.map((modifier) => applySpeedModifier(1.7, modifier))).toEqual([
      0.85, 1.275, 1.7, 2.125, 2.55,
    ]);
    expect(classifySpeed(1.7 * 0.75).band).toBe("normal");
    expect(classifySpeed(1.7 * 1.25).band).toBe("fast");
    expect(classifySpeed(1.7 * 1.5).band).toBe("very-fast");
  });

  it("[TR-361][TR-362] resolves LOS and alternate speeds without mutation", () => {
    const speed = { base: 1.7, alternate: [2.0], losAcceleration: 0.1 };
    expect(speedVariants(speed, { includeAlternate: true })).toEqual([1.7, 2]);
    expect(speedVariants(speed, { includeAlternate: true, lineOfSight: true })).toEqual([1.8, 2.1]);
    expect(speed).toEqual({ base: 1.7, alternate: [2.0], losAcceleration: 0.1 });
  });

  it("[TR-378][TR-379][TR-380][TR-381][TR-382] handles 2/many/irregular taps and caps history", () => {
    const calculator = new BpmCalculator({ maxTapHistory: 3, precision: 0.01 });
    expect(calculator.tap(0).bpm).toBeNull();
    expect(calculator.tap(500).bpm).toBe(120);
    calculator.tap(1010);
    const capped = calculator.tap(1510);
    expect(capped.timestamps).toEqual([500, 1010, 1510]);
    expect(capped.bpm).toBeCloseTo(118.8, 1);
  });

  it("[TR-353][TR-354][TR-384] resets, rounds to configured precision and applies calibration", () => {
    const calculator = new BpmCalculator({ precision: 0.1, calibrationOffset: 0.2 });
    calculator.tap(0);
    calculator.tap(503);
    expect(calculator.measurement.bpm).toBeCloseTo(119.3, 8);
    expect(calculator.measurement.calibrationOffset).toBe(0.2);
    expect(calculator.measurement.metersPerSecond).toBeCloseTo(1.9, 8);
    calculator.reset();
    expect(calculator.measurement.timestamps).toEqual([]);
    expect(calculator.measurement.bpm).toBeNull();
  });

  it("rejects invalid audio and calibration at the boundary", () => {
    expect(errorCode(() => speedToBpm(0))).toBe("invalid-audio");
    expect(errorCode(() => bpmToSpeed(Number.NaN))).toBe("invalid-audio");
    expect(errorCode(() => createMeasurement([0, 500], { calibrationOffset: Number.NaN }))).toBe(
      "invalid-calibration",
    );
    expect(errorCode(() => createMeasurement([0, 500], { calibrationOffset: -2 }))).toBe(
      "invalid-calibration",
    );
    expect(errorCode(() => createMeasurement([500, 0]))).toBe("invalid-audio");
    expect(errorCode(() => createMeasurement([0, 50]))).toBe("invalid-audio");
  });
});

describe("S6 deterministic audio analysis and session lifecycle", () => {
  it("[TR-366][TR-367][TR-368][TR-369][TR-370][TR-371][TR-372] detects synthetic footsteps and filters noise", () => {
    const analyzer = new AudioBpmAnalyzer({ threshold: 0.5, clock: { now: () => 0 } });
    const frame = (timestampMs: number, amplitude: number): AudioFrame => ({
      timestampMs,
      sampleRate: 48_000,
      samples: [amplitude, 0, -amplitude],
    });
    analyzer.ingest(frame(0, 0.1));
    analyzer.ingest(frame(0, 0.8));
    analyzer.ingest(frame(500, 0.8));
    expect(analyzer.measurement.bpm).toBe(120);
    expect(() =>
      analyzer.ingest({ timestampMs: 700, sampleRate: 48_000, samples: [Number.NaN] }),
    ).toThrowError(BpmAnalysisError);
  });

  it("[TR-347][TR-348][TR-349][TR-350][TR-383] supports manual tap/reset through a clock", async () => {
    let emit: ((frame: AudioFrame) => void) | undefined;
    let closeCount = 0;
    const adapter = {
      open: async () =>
        ({
          kind: "fixture" as const,
          subscribe: (listener: (frame: AudioFrame) => void) => {
            emit = listener;
            return () => {
              emit = undefined;
            };
          },
          close: () => {
            closeCount += 1;
          },
        }) satisfies AudioSourceHandle,
    };
    const clock = new FixtureClock();
    const session = new BpmAudioSession(adapter, { source: "fixture", clock });
    await session.start();
    clock.advance(0);
    session.tap();
    clock.advance(500);
    session.tap();
    expect(session.snapshot.measurement.bpm).toBe(120);
    emit?.({ timestampMs: 1000, sampleRate: 48_000, samples: [0.9] });
    expect(session.snapshot.measurement.bpm).toBe(120);
    session.reset();
    expect(session.snapshot.measurement.bpm).toBeNull();
    await session.stop();
    expect(closeCount).toBe(1);
  });

  it("[TR-361 lifecycle] restarts cleanly and never leaks frame listeners", async () => {
    const listeners = new Set<(frame: AudioFrame) => void>();
    let closeCount = 0;
    const adapter = {
      open: async () =>
        ({
          kind: "fixture" as const,
          subscribe: (listener: (frame: AudioFrame) => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          close: () => {
            closeCount += 1;
          },
        }) satisfies AudioSourceHandle,
    };
    const session = new BpmAudioSession(adapter, { source: "fixture" });
    await session.start();
    expect(listeners.size).toBe(1);
    await session.stop();
    expect(listeners.size).toBe(0);
    await session.start();
    expect(listeners.size).toBe(1);
    await session.stop();
    expect(listeners.size).toBe(0);
    expect(closeCount).toBe(2);
  });

  it("surfaces permission errors and cleans up failed starts", async () => {
    let receivedSignal: AbortSignal | undefined;
    const adapter = {
      open: async (_kind: "microphone", signal?: AbortSignal): Promise<AudioSourceHandle> => {
        receivedSignal = signal;
        throw new BpmAnalysisError("permission-denied", "denied");
      },
    };
    const session = new BpmAudioSession(adapter);
    await expect(session.start("microphone")).rejects.toMatchObject({ code: "permission-denied" });
    expect(receivedSignal?.aborted).toBe(false);
    expect(session.snapshot.state).toBe("error");
    await session.stop();
    expect(session.snapshot.state).toBe("stopped");
  });

  it("does not retain listeners after dispose", async () => {
    let sessionListeners = 0;
    const adapter = createFixtureAudioSourceAdapter();
    const session = new BpmAudioSession(adapter, { source: "fixture" });
    const unsubscribe = session.subscribe(() => {
      sessionListeners += 1;
    });
    unsubscribe();
    await session.dispose();
    expect(sessionListeners).toBe(1); // only the immediate subscription snapshot
  });

  it("fixture adapters are deterministic and clean up subscribers", async () => {
    const adapter = createFixtureAudioSourceAdapter();
    const session = new BpmAudioSession(adapter);
    await session.start("fixture");
    expect(adapter.listenerCount).toBe(1);
    adapter.emit({ timestampMs: 0, sampleRate: 48_000, samples: [0.9] });
    adapter.emit({ timestampMs: 500, sampleRate: 48_000, samples: [0.9] });
    expect(session.snapshot.measurement.bpm).toBe(120);
    await session.stop();
    expect(adapter.listenerCount).toBe(0);
    expect(adapter.closeCount).toBe(1);
  });

  it("synthesizes local speed cues and cleans up bounded output playback", async () => {
    const cue = synthesizeFootstepCue({ speedMetersPerSecond: 1.7, surface: "wood" });
    expect(cue.samples.length).toBe(7_938);
    expect([...cue.samples]).toEqual([
      ...synthesizeFootstepCue({ speedMetersPerSecond: 1.7, surface: "wood" }).samples,
    ]);
    expect(cue.samples.some((sample) => sample !== 0)).toBe(true);

    const adapter = createFixtureAudioOutputAdapter();
    const player = new GhostSpeedAudioPlayer(adapter, { maxConcurrent: 2, volume: 0.5 });
    const first = await player.preview({ speedMetersPerSecond: 1, surface: "concrete" });
    await player.play({ speedMetersPerSecond: 2, surface: "carpet" });
    await player.play({ speedMetersPerSecond: 3, surface: "wood" });
    expect(first).not.toBeNull();
    expect(player.activeCount).toBe(2);
    expect(adapter.stopCount).toBe(1);
    await player.setMuted(true);
    expect(player.activeCount).toBe(0);
    expect(adapter.activeCount).toBe(0);
    expect(await player.play({ speedMetersPerSecond: 1.7, surface: "wood" })).toBeNull();
    await player.dispose();
  });
});
