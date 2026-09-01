import { describe, expect, it, vi } from "vitest";
import {
  COOLDOWN_DURATIONS_MS,
  FakeClock,
  HUNT_DURATIONS_MS,
  INCENSE_DURATIONS_MS,
  TimerEngine,
  resolveCooldownDuration,
  resolveHuntDuration,
  resolveIncenseDuration,
  type TimerScheduler,
} from "@phasmo/timers";

class FakeScheduler implements TimerScheduler {
  private nextHandle = 0;
  readonly pending = new Map<number, () => void>();
  readonly delays: number[] = [];

  setTimeout(callback: () => void, delayMs: number): number {
    const handle = this.nextHandle++;
    this.pending.set(handle, callback);
    this.delays.push(delayMs);
    return handle;
  }

  clearTimeout(handle: unknown): void {
    this.pending.delete(handle as number);
  }

  runScheduled(): void {
    for (const callback of [...this.pending.values()]) callback();
    this.pending.clear();
  }
}

describe("S5 TimerEngine duration rules", () => {
  it("resolves incense thresholds for normal, Demon, and Spirit", () => {
    expect(resolveIncenseDuration()).toBe(INCENSE_DURATIONS_MS.normal);
    expect(resolveIncenseDuration({ ghostId: "Demon" })).toBe(INCENSE_DURATIONS_MS.demon);
    expect(resolveIncenseDuration({ variant: "spirit" })).toBe(INCENSE_DURATIONS_MS.spirit);
  });

  it("resolves difficulty/map combinations, cursed hunts, and custom durations", () => {
    expect(resolveHuntDuration({ difficulty: "amateur", mapSize: "small" })).toBe(
      HUNT_DURATIONS_MS.amateur.small,
    );
    expect(resolveHuntDuration({ difficulty: { mode: "intermediate" }, mapSize: "large" })).toBe(
      HUNT_DURATIONS_MS.intermediate.large,
    );
    expect(
      resolveHuntDuration({ difficulty: "professional", mapSize: "medium", cursed: true }),
    ).toBe(60_000);
    expect(resolveHuntDuration({ difficulty: "custom", customDurationMs: 1_001 })).toBe(1_001);
    expect(() => resolveHuntDuration({ difficulty: "custom" })).toThrow();
    expect(resolveCooldownDuration()).toBe(COOLDOWN_DURATIONS_MS.normal);
    expect(resolveCooldownDuration({ ghostId: "demon" })).toBe(COOLDOWN_DURATIONS_MS.demon);
  });
});

describe("S5 TimerEngine lifecycle", () => {
  it("derives remaining time from a monotonic fake clock and completes at the exact boundary", () => {
    const clock = new FakeClock(100);
    const scheduler = new FakeScheduler();
    const engine = new TimerEngine({ clock, scheduler, autoCooldown: false });
    const started = engine.startIncense({ durationMs: 1_000, thresholdsMs: [501, 500, 499, 0] });
    expect(started).toMatchObject({
      status: "running",
      startedAt: 100,
      remainingMs: 1_000,
      progress: 0,
    });
    clock.advance(499);
    expect(engine.getTimer("incense")).toMatchObject({ remainingMs: 501, status: "running" });
    clock.advance(1);
    expect(engine.getTimer("incense")).toMatchObject({ remainingMs: 500, status: "running" });
    clock.advance(499);
    expect(engine.getTimer("incense")).toMatchObject({ remainingMs: 1, status: "running" });
    clock.advance(1);
    expect(engine.getTimer("incense")).toMatchObject({
      remainingMs: 0,
      elapsedMs: 1_000,
      progress: 1,
      status: "completed",
    });
    expect(scheduler.pending.size).toBe(0);
  });

  it("handles zero-duration timers immediately and recovers after a long sleep", () => {
    const clock = new FakeClock();
    const scheduler = new FakeScheduler();
    const engine = new TimerEngine({ clock, scheduler, autoCooldown: false });
    expect(engine.startIncense({ durationMs: 0 })).toMatchObject({
      status: "completed",
      remainingMs: 0,
      progress: 1,
    });
    engine.startCooldown({ durationMs: 2_000 });
    clock.advance(100_000);
    scheduler.runScheduled();
    expect(engine.getTimer("cooldown")).toMatchObject({
      status: "completed",
      elapsedMs: 2_000,
      remainingMs: 0,
    });
  });

  it("emits each threshold once, including exact and zero boundaries", () => {
    const clock = new FakeClock();
    const alerts: number[] = [];
    const engine = new TimerEngine({
      clock,
      autoCooldown: false,
      onAlert: (alert) => {
        if (alert.kind === "threshold") alerts.push(alert.threshold!.remainingMs);
      },
    });
    engine.startIncense({ durationMs: 1_000, thresholdsMs: [500, 0, 500] });
    clock.advance(500);
    engine.tick();
    engine.tick();
    clock.advance(500);
    engine.tick();
    expect(alerts).toEqual([500, 0]);
  });

  it("pauses by shifting effective startedAt on resume, so paused time never counts", () => {
    const clock = new FakeClock();
    const engine = new TimerEngine({ clock, autoCooldown: false });
    engine.startHunt({ durationMs: 1_000 });
    clock.advance(400);
    expect(engine.pause("hunt")).toMatchObject({
      status: "paused",
      elapsedMs: 400,
      remainingMs: 600,
      pausedAt: 400,
    });
    clock.advance(10_000);
    expect(engine.getTimer("hunt")).toMatchObject({
      status: "paused",
      elapsedMs: 400,
      remainingMs: 600,
    });
    expect(engine.resume("hunt")).toMatchObject({
      status: "running",
      startedAt: 10_000,
      pausedAt: null,
      remainingMs: 600,
    });
    clock.advance(599);
    expect(engine.getTimer("hunt")).toMatchObject({ status: "running", remainingMs: 1 });
  });

  it("keeps elapsed time monotonic when a platform clock moves backwards", () => {
    const clock = new FakeClock();
    const engine = new TimerEngine({ clock, autoCooldown: false });
    engine.startCooldown({ durationMs: 1_000 });
    clock.advance(600);
    expect(engine.getTimer("cooldown")?.elapsedMs).toBe(600);
    clock.set(200);
    expect(engine.getTimer("cooldown")?.elapsedMs).toBe(600);
    clock.set(1_000);
    expect(engine.getTimer("cooldown")?.elapsedMs).toBe(1_000);
  });

  it("supports simultaneous timers and starts one cooldown after hunt completion", () => {
    const clock = new FakeClock();
    const scheduler = new FakeScheduler();
    const engine = new TimerEngine({ clock, scheduler, autoCooldown: true });
    engine.startIncense({ durationMs: 2_000 });
    engine.startHunt({ durationMs: 1_000 });
    clock.advance(1_000);
    const state = engine.tick();
    expect(state.timers).toHaveLength(3);
    expect(engine.getTimer("hunt")).toMatchObject({ status: "completed", remainingMs: 0 });
    expect(engine.getTimer("incense")).toMatchObject({ status: "running", remainingMs: 1_000 });
    expect(engine.getTimer("cooldown")).toMatchObject({
      status: "running",
      durationMs: COOLDOWN_DURATIONS_MS.normal,
    });
    expect(new Set(state.timers.map((timer) => timer.id)).size).toBe(3);
  });

  it("keeps a wakeup scheduled for remaining simultaneous timers after pause/reset", () => {
    const clock = new FakeClock();
    const scheduler = new FakeScheduler();
    const engine = new TimerEngine({ clock, scheduler, autoCooldown: false });
    engine.startIncense({ durationMs: 2_000 });
    engine.startHunt({ durationMs: 1_000 });
    expect(scheduler.pending.size).toBe(1);
    engine.pause("hunt");
    expect(scheduler.pending.size).toBe(1);
    clock.advance(2_000);
    scheduler.runScheduled();
    expect(engine.getTimer("incense")).toMatchObject({ status: "completed" });
  });

  it("deduplicates listeners and restores typed persistence state", () => {
    const clock = new FakeClock(5);
    const engine = new TimerEngine({ clock, autoCooldown: false });
    engine.startIncense({ durationMs: 1_000 });
    clock.advance(100);
    engine.pause("incense");
    const persisted = engine.exportState();
    const restored = new TimerEngine({ clock, autoCooldown: true });
    const listener = vi.fn();
    const unsubscribe = restored.subscribe(listener);
    restored.subscribe(listener);
    restored.reload(persisted);
    expect(restored.getTimer("incense")).toMatchObject({
      status: "paused",
      elapsedMs: 100,
      remainingMs: 900,
    });
    expect(restored.autoCooldownEnabled).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    expect(() => restored.deserialize("not json")).toThrow();
    expect(() =>
      restored.reload({
        ...persisted,
        timers: [{ ...persisted.timers[0]!, status: "running", startedAt: null }],
      }),
    ).toThrow();
  });

  it("resets idempotently and can stop a hunt into an auto cooldown", () => {
    const clock = new FakeClock();
    const engine = new TimerEngine({ clock, autoCooldown: true });
    engine.startHunt({ durationMs: 1_000 });
    expect(engine.stopHunt()).toMatchObject({ status: "idle" });
    expect(engine.getTimer("cooldown")).toMatchObject({ status: "running" });
    expect(engine.reset("cooldown")).toMatchObject({
      status: "idle",
      startedAt: null,
      pausedAt: null,
    });
    expect(engine.reset("cooldown")).toMatchObject({ status: "idle" });
  });

  it("resets every timer when stopped", () => {
    const clock = new FakeClock();
    const engine = new TimerEngine({ clock, autoCooldown: false });

    for (const kind of ["hunt", "incense", "cooldown"] as const) {
      engine.start(kind, { durationMs: 1_000 });
      clock.advance(400);
      expect(engine.stop(kind)).toMatchObject({
        status: "idle",
        startedAt: null,
        pausedAt: null,
        elapsedMs: 0,
        remainingMs: 1_000,
      });
    }
  });

  it("replays arbitrary monotonic advances without negative remaining time or progress", () => {
    const clock = new FakeClock();
    const engine = new TimerEngine({ clock, autoCooldown: false });
    engine.startHunt({ durationMs: 777 });
    for (const delta of [0, 1, 19, 200, 557, 10_000]) {
      clock.advance(delta);
      const timer = engine.tick().timers.find((candidate) => candidate.kind === "hunt")!;
      expect(timer.remainingMs).toBeGreaterThanOrEqual(0);
      expect(timer.remainingMs).toBeLessThanOrEqual(777);
      expect(timer.progress).toBeGreaterThanOrEqual(0);
      expect(timer.progress).toBeLessThanOrEqual(1);
    }
  });
});
