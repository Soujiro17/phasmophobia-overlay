import { timerSchema, type Timer } from "@phasmo/domain";

export type DifficultyMode =
  "amateur" | "intermediate" | "professional" | "nightmare" | "insanity" | "custom";
export type TimerKind = Timer["kind"];
export type TimerStatus = Timer["status"];

export const TIMERS_PACKAGE = "@phasmo/timers" as const;

/** A clock whose readings never depend on wall-clock/calendar changes. */
export interface MonotonicClock {
  now(): number;
}

export type TimerClock = MonotonicClock;

/** The production clock. `performance.now()` continues across sleep/tab switches. */
export const systemMonotonicClock: MonotonicClock = {
  now: () => globalThis.performance.now(),
};

/** Small deterministic clock useful for unit, integration, and replay tests. */
export class FakeClock implements MonotonicClock {
  private currentMs: number;

  constructor(startMs = 0) {
    assertFiniteTime(startMs);
    this.currentMs = startMs;
  }

  now(): number {
    return this.currentMs;
  }

  set(nowMs: number): void {
    assertFiniteTime(nowMs);
    this.currentMs = nowMs;
  }

  advance(deltaMs: number): void {
    if (!Number.isFinite(deltaMs)) throw new RangeError("Clock delta must be finite");
    this.set(this.currentMs + deltaMs);
  }
}

export interface TimerScheduler {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const systemScheduler: TimerScheduler = {
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type MapSize = "small" | "medium" | "large";
export type IncenseVariant = "normal" | "demon" | "spirit";

export const INCENSE_DURATIONS_MS: Readonly<Record<IncenseVariant, number>> = {
  normal: 90_000,
  demon: 60_000,
  spirit: 180_000,
};

export const HUNT_DURATIONS_MS: Readonly<
  Record<Exclude<DifficultyMode, "custom">, Readonly<Record<MapSize, number>>>
> = {
  amateur: { small: 25_000, medium: 30_000, large: 35_000 },
  intermediate: { small: 35_000, medium: 40_000, large: 45_000 },
  professional: { small: 50_000, medium: 60_000, large: 70_000 },
  nightmare: { small: 50_000, medium: 60_000, large: 70_000 },
  insanity: { small: 50_000, medium: 60_000, large: 70_000 },
};

export const COOLDOWN_DURATIONS_MS = {
  normal: 25_000,
  demon: 20_000,
} as const;

export interface IncenseDurationOptions {
  variant?: IncenseVariant;
  ghostId?: string | null;
  durationMs?: number;
}

export interface HuntDurationOptions {
  difficulty?: DifficultyMode | { mode: DifficultyMode };
  mapSize?: MapSize;
  cursed?: boolean;
  customDurationMs?: number;
  durationMs?: number;
}

export interface CooldownDurationOptions {
  ghostId?: string | null;
  durationMs?: number;
}

const normalizeGhostId = (ghostId: string | null | undefined): string =>
  ghostId?.trim().toLowerCase() ?? "";

export function resolveIncenseDuration(
  options: IncenseDurationOptions | IncenseVariant = {},
): number {
  if (typeof options === "string") return INCENSE_DURATIONS_MS[options];
  if (options.durationMs !== undefined) return nonnegativeDuration(options.durationMs, "incense");
  const ghostId = normalizeGhostId(options.ghostId);
  const variant =
    options.variant ?? (ghostId === "demon" ? "demon" : ghostId === "spirit" ? "spirit" : "normal");
  return INCENSE_DURATIONS_MS[variant];
}

export function resolveHuntDuration(options: HuntDurationOptions = {}): number {
  if (options.durationMs !== undefined) return nonnegativeDuration(options.durationMs, "hunt");
  if (options.customDurationMs !== undefined)
    return nonnegativeDuration(options.customDurationMs, "custom hunt");
  if (options.cursed) return 60_000;
  const difficulty =
    typeof options.difficulty === "object"
      ? options.difficulty.mode
      : (options.difficulty ?? "professional");
  if (difficulty === "custom")
    throw new RangeError("Custom hunts require customDurationMs or durationMs");
  return HUNT_DURATIONS_MS[difficulty]![options.mapSize ?? "medium"]!;
}

export function resolveCooldownDuration(options: CooldownDurationOptions = {}): number {
  if (options.durationMs !== undefined) return nonnegativeDuration(options.durationMs, "cooldown");
  return normalizeGhostId(options.ghostId) === "demon"
    ? COOLDOWN_DURATIONS_MS.demon
    : COOLDOWN_DURATIONS_MS.normal;
}

export interface TimerThreshold {
  /** Remaining time at or below which this alert is emitted. */
  readonly remainingMs: number;
  readonly id?: string;
}

export interface TimerStartOptions {
  durationMs?: number;
  thresholdsMs?: readonly number[];
  thresholds?: readonly TimerThreshold[];
}

export interface IncenseStartOptions extends TimerStartOptions, IncenseDurationOptions {}
export interface HuntStartOptions extends TimerStartOptions, HuntDurationOptions {}
export interface CooldownStartOptions extends TimerStartOptions, CooldownDurationOptions {}

export interface TimerSnapshot extends Timer {
  readonly elapsedMs: number;
  readonly remainingMs: number;
  readonly progress: number;
  readonly thresholds: readonly TimerThresholdState[];
}

export interface TimerThresholdState extends TimerThreshold {
  readonly reached: boolean;
}

export interface TimerEngineSnapshot {
  readonly nowMs: number;
  readonly timers: readonly TimerSnapshot[];
}

export interface TimerEnginePersistence {
  readonly schemaVersion: 1;
  readonly savedAtMs: number;
  readonly autoCooldown: boolean;
  readonly timers: readonly Timer[];
}

/** Persistence aliases kept explicit for consumers that store the engine state. */
export type PersistedTimerEngineState = TimerEnginePersistence;
export type TimerEngineState = TimerEnginePersistence;

export interface TimerAlert {
  readonly kind: "threshold" | "completed";
  readonly timer: TimerSnapshot;
  readonly threshold?: TimerThreshold;
}

export type TimerEngineEvent =
  | { readonly type: "changed"; readonly state: TimerEngineSnapshot }
  | { readonly type: "alert"; readonly alert: TimerAlert }
  | { readonly type: "completed"; readonly timer: TimerSnapshot };

export type TimerStateListener = (state: TimerEngineSnapshot) => void;
export type TimerEventListener = (event: TimerEngineEvent) => void;

export interface TimerEngineOptions {
  clock?: MonotonicClock;
  scheduler?: TimerScheduler;
  autoCooldown?: boolean;
  onAlert?: (alert: TimerAlert) => void;
}

const timerOrder: readonly TimerKind[] = ["incense", "hunt", "cooldown"];
const clone = <T>(value: T): T => structuredClone(value);

export class TimerEngine {
  private readonly clock: MonotonicClock;
  private readonly scheduler: TimerScheduler;
  private readonly listeners = new Set<TimerStateListener>();
  private readonly eventListeners = new Set<TimerEventListener>();
  private readonly timers = new Map<TimerKind, Timer>();
  private readonly thresholds = new Map<TimerKind, TimerThreshold[]>();
  private readonly reachedThresholds = new Map<TimerKind, Set<string>>();
  private readonly alertHandler: ((alert: TimerAlert) => void) | undefined;
  private scheduledHandle: unknown = undefined;
  private lastNowMs: number;
  private autoCooldown: boolean;

  constructor(options: TimerEngineOptions = {}) {
    this.clock = options.clock ?? systemMonotonicClock;
    this.scheduler = options.scheduler ?? systemScheduler;
    this.alertHandler = options.onAlert;
    this.autoCooldown = options.autoCooldown ?? true;
    this.lastNowMs = this.readClock();
  }

  get autoCooldownEnabled(): boolean {
    return this.autoCooldown;
  }

  setAutoCooldown(enabled: boolean): void {
    this.autoCooldown = enabled;
    this.emitChanged();
  }

  subscribe(listener: TimerStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeEvents(listener: TimerEventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onStateChange(listener: TimerStateListener): () => void {
    return this.subscribe(listener);
  }

  getState(): TimerEngineSnapshot {
    this.refresh();
    return this.snapshot(this.lastNowMs);
  }

  getTimers(): readonly TimerSnapshot[] {
    return this.getState().timers;
  }

  getTimer(kind: TimerKind): TimerSnapshot | undefined {
    return this.getTimers().find((timer) => timer.kind === kind);
  }

  startIncense(options: IncenseStartOptions | IncenseVariant = {}): TimerSnapshot {
    const normalized = typeof options === "string" ? { variant: options } : options;
    return this.startTimer("incense", resolveIncenseDuration(normalized), normalized);
  }

  startHunt(options: HuntStartOptions = {}): TimerSnapshot {
    return this.startTimer("hunt", resolveHuntDuration(options), options);
  }

  startCooldown(options: CooldownStartOptions = {}): TimerSnapshot {
    return this.startTimer("cooldown", resolveCooldownDuration(options), options);
  }

  start(kind: TimerKind, options: TimerStartOptions = {}): TimerSnapshot {
    const duration =
      options.durationMs === undefined
        ? (this.timers.get(kind)?.durationMs ?? 0)
        : nonnegativeDuration(options.durationMs, kind);
    return this.startTimer(kind, duration, options);
  }

  stop(kind: TimerKind, options: { autoCooldown?: boolean } = {}): TimerSnapshot {
    this.refresh();
    const timer = this.requireTimer(kind);
    const stopped: Timer = { ...timer, status: "idle", startedAt: null, pausedAt: null };
    this.timers.set(kind, stopped);
    this.clearThresholds(kind);
    this.emitChanged();
    if (kind === "hunt" && (options.autoCooldown ?? this.autoCooldown)) this.startCooldown();
    else this.scheduleNextWakeup();
    return this.requireSnapshot(kind);
  }

  stopHunt(options: { autoCooldown?: boolean } = {}): TimerSnapshot {
    return this.stop("hunt", options);
  }

  pause(kind: TimerKind): TimerSnapshot {
    this.refresh();
    const timer = this.requireTimer(kind);
    if (timer.status !== "running") return this.requireSnapshot(kind);
    this.timers.set(kind, { ...timer, status: "paused", pausedAt: this.lastNowMs });
    this.cancelSchedule();
    this.emitChanged();
    this.scheduleNextWakeup();
    return this.requireSnapshot(kind);
  }

  resume(kind: TimerKind): TimerSnapshot {
    this.refresh();
    const timer = this.requireTimer(kind);
    if (timer.status !== "paused" || timer.startedAt === null || timer.pausedAt === null)
      return this.requireSnapshot(kind);
    const pausedDuration = Math.max(0, this.lastNowMs - timer.pausedAt);
    this.timers.set(kind, {
      ...timer,
      status: "running",
      startedAt: timer.startedAt + pausedDuration,
      pausedAt: null,
    });
    this.emitChanged();
    this.scheduleNextWakeup();
    return this.requireSnapshot(kind);
  }

  reset(kind: TimerKind): TimerSnapshot {
    this.refresh();
    const timer = this.requireTimer(kind);
    this.timers.set(kind, { ...timer, status: "idle", startedAt: null, pausedAt: null });
    this.clearThresholds(kind);
    this.cancelSchedule();
    this.emitChanged();
    this.scheduleNextWakeup();
    return this.requireSnapshot(kind);
  }

  resetAll(): TimerEngineSnapshot {
    for (const kind of [...this.timers.keys()]) this.reset(kind);
    return this.getState();
  }

  /** Reset investigation-owned timers; retained as a named seam for UI/session code. */
  resetInvestigation(options: { cancelTimers?: boolean } = {}): TimerEngineSnapshot {
    if (options.cancelTimers ?? true) return this.resetAll();
    return this.getState();
  }

  exportState(): TimerEnginePersistence {
    this.refresh();
    return clone({
      schemaVersion: 1 as const,
      savedAtMs: this.lastNowMs,
      autoCooldown: this.autoCooldown,
      timers: timerOrder
        .map((kind) => this.timers.get(kind))
        .filter((timer): timer is Timer => timer !== undefined),
    });
  }

  serialize(): string {
    return JSON.stringify(this.exportState());
  }

  reload(state: TimerEnginePersistence): TimerEngineSnapshot {
    validatePersistence(state);
    this.cancelSchedule();
    this.timers.clear();
    this.thresholds.clear();
    this.reachedThresholds.clear();
    this.autoCooldown = state.autoCooldown;
    for (const timer of state.timers) {
      if (this.timers.has(timer.kind)) throw new TypeError(`Duplicate ${timer.kind} timer`);
      this.timers.set(timer.kind, clone(timer));
      this.thresholds.set(timer.kind, []);
      this.reachedThresholds.set(timer.kind, new Set());
    }
    this.lastNowMs = this.readClock();
    this.refresh();
    this.emitChanged();
    return this.snapshot(this.lastNowMs);
  }

  load(state: TimerEnginePersistence): TimerEngineSnapshot {
    return this.reload(state);
  }

  deserialize(serialized: string): TimerEngineSnapshot {
    let parsed: unknown;
    try {
      parsed = JSON.parse(serialized) as unknown;
    } catch (error) {
      throw new TypeError("Timer persistence is not valid JSON", { cause: error });
    }
    return this.reload(parsed as TimerEnginePersistence);
  }

  /** Force a truth refresh after a renderer wake-up; no interval is required. */
  tick(): TimerEngineSnapshot {
    this.refresh();
    return this.snapshot(this.lastNowMs);
  }

  private startTimer(
    kind: TimerKind,
    durationMs: number,
    options: TimerStartOptions,
  ): TimerSnapshot {
    this.refresh();
    const current = this.timers.get(kind);
    if (current?.status === "running") return this.requireSnapshot(kind);
    const thresholds = normalizeThresholds(options, durationMs);
    this.timers.set(kind, {
      id: kind,
      kind,
      status: "running",
      startedAt: this.lastNowMs,
      pausedAt: null,
      durationMs,
    });
    this.thresholds.set(kind, thresholds);
    this.reachedThresholds.set(kind, new Set());
    this.emitChanged();
    this.refresh();
    this.scheduleNextWakeup();
    return this.requireSnapshot(kind);
  }

  private refresh(): void {
    const now = this.readClock();
    this.lastNowMs = now;
    let stateChanged = false;
    for (const [kind, timer] of [...this.timers.entries()]) {
      if (timer.status !== "running" || timer.startedAt === null) continue;
      const elapsed = Math.max(0, now - timer.startedAt);
      const remaining = Math.max(0, timer.durationMs - elapsed);
      for (const threshold of this.thresholds.get(kind) ?? []) {
        const thresholdKey = threshold.id ?? String(threshold.remainingMs);
        const reached = this.reachedThresholds.get(kind) ?? new Set<string>();
        if (remaining <= threshold.remainingMs && !reached.has(thresholdKey)) {
          reached.add(thresholdKey);
          this.reachedThresholds.set(kind, reached);
          this.emitAlert({ kind: "threshold", timer: this.makeSnapshot(timer, now), threshold });
          stateChanged = true;
        }
      }
      if (remaining <= 0) {
        const completed: Timer = { ...timer, status: "completed", pausedAt: null };
        this.timers.set(kind, completed);
        stateChanged = true;
        this.emitAlert({ kind: "completed", timer: this.makeSnapshot(completed, now) });
        this.event({ type: "completed", timer: this.makeSnapshot(completed, now) });
        if (kind === "hunt" && this.autoCooldown) this.startCooldown();
      }
    }
    this.scheduleNextWakeup();
    if (stateChanged) this.emitChanged();
  }

  private snapshot(now: number): TimerEngineSnapshot {
    return clone({
      nowMs: now,
      timers: timerOrder
        .map((kind) => this.timers.get(kind))
        .filter((timer): timer is Timer => timer !== undefined)
        .map((timer) => this.makeSnapshot(timer, now)),
    });
  }

  private makeSnapshot(timer: Timer, now: number): TimerSnapshot {
    const elapsedMs =
      timer.startedAt === null
        ? 0
        : timer.status === "paused" && timer.pausedAt !== null
          ? Math.max(0, timer.pausedAt - timer.startedAt)
          : timer.status === "running"
            ? Math.max(0, now - timer.startedAt)
            : timer.status === "completed"
              ? timer.durationMs
              : 0;
    const remainingMs = Math.max(0, Math.min(timer.durationMs, timer.durationMs - elapsedMs));
    const progress = timer.durationMs === 0 ? 1 : Math.min(1, elapsedMs / timer.durationMs);
    const reached = this.reachedThresholds.get(timer.kind) ?? new Set<string>();
    const thresholds = (this.thresholds.get(timer.kind) ?? []).map((threshold) => ({
      ...threshold,
      reached: reached.has(threshold.id ?? String(threshold.remainingMs)),
    }));
    return { ...clone(timer), elapsedMs, remainingMs, progress, thresholds };
  }

  private requireTimer(kind: TimerKind): Timer {
    const timer = this.timers.get(kind);
    if (!timer) throw new Error(`No ${kind} timer has been configured; start it first`);
    return timer;
  }

  private requireSnapshot(kind: TimerKind): TimerSnapshot {
    return this.makeSnapshot(this.requireTimer(kind), this.lastNowMs);
  }

  private emitChanged(): void {
    const state = this.snapshot(this.lastNowMs);
    this.event({ type: "changed", state });
    for (const listener of this.listeners) listener(clone(state));
  }

  private emitAlert(alert: TimerAlert): void {
    const copy = clone(alert);
    this.alertHandler?.(copy);
    this.event({ type: "alert", alert: copy });
  }

  private event(event: TimerEngineEvent): void {
    for (const listener of this.eventListeners) listener(clone(event));
  }

  private clearThresholds(kind: TimerKind): void {
    this.thresholds.set(kind, []);
    this.reachedThresholds.set(kind, new Set());
  }

  private cancelSchedule(): void {
    if (this.scheduledHandle !== undefined) {
      this.scheduler.clearTimeout(this.scheduledHandle);
      this.scheduledHandle = undefined;
    }
  }

  private scheduleNextWakeup(): void {
    this.cancelSchedule();
    let delay: number | undefined;
    for (const timer of this.timers.values()) {
      if (timer.status !== "running" || timer.startedAt === null) continue;
      const elapsed = Math.max(0, this.lastNowMs - timer.startedAt);
      const remaining = Math.max(0, timer.durationMs - elapsed);
      const nextThreshold = (this.thresholds.get(timer.kind) ?? [])
        .filter(
          (threshold) =>
            !this.reachedThresholds
              .get(timer.kind)
              ?.has(threshold.id ?? String(threshold.remainingMs)),
        )
        .map((threshold) => Math.max(0, remaining - threshold.remainingMs))
        .sort((a, b) => a - b)[0];
      const candidate = Math.max(0, Math.min(remaining, nextThreshold ?? remaining));
      delay = delay === undefined ? candidate : Math.min(delay, candidate);
    }
    if (delay === undefined) return;
    this.scheduledHandle = this.scheduler.setTimeout(() => {
      this.scheduledHandle = undefined;
      this.refresh();
    }, delay);
  }

  private readClock(): number {
    const value = this.clock.now();
    assertFiniteTime(value);
    // A broken/platform clock that moves backward cannot make elapsed time regress.
    return Math.max(this.lastNowMs ?? value, value);
  }
}

export function normalizeThresholds(
  options: Pick<TimerStartOptions, "thresholdsMs" | "thresholds">,
  durationMs: number,
): TimerThreshold[] {
  const thresholds: TimerThreshold[] = options.thresholds
    ? options.thresholds.map((threshold) => ({ ...threshold }))
    : (options.thresholdsMs ?? []).map((remainingMs) => ({ remainingMs }));
  const seen = new Set<string>();
  return thresholds
    .map((threshold) => ({ ...threshold, id: threshold.id ?? String(threshold.remainingMs) }))
    .filter((threshold) => {
      if (
        !Number.isFinite(threshold.remainingMs) ||
        threshold.remainingMs < 0 ||
        threshold.remainingMs > durationMs
      )
        throw new RangeError(`Threshold must be between 0 and ${durationMs}ms`);
      if (seen.has(threshold.id)) return false;
      seen.add(threshold.id);
      return true;
    })
    .sort((left, right) => right.remainingMs - left.remainingMs);
}

function validatePersistence(value: unknown): asserts value is TimerEnginePersistence {
  if (typeof value !== "object" || value === null)
    throw new TypeError("Timer persistence must be an object");
  const candidate = value as Record<string, unknown>;
  if (
    candidate.schemaVersion !== 1 ||
    typeof candidate.autoCooldown !== "boolean" ||
    !Array.isArray(candidate.timers)
  )
    throw new TypeError("Unsupported timer persistence state");
  if (!Number.isFinite(candidate.savedAtMs) || (candidate.savedAtMs as number) < 0)
    throw new TypeError("Timer persistence savedAtMs must be a nonnegative finite number");
  const seen = new Set<string>();
  for (const timer of candidate.timers) {
    const parsed = timerSchema.safeParse(timer);
    if (!parsed.success) throw new TypeError("Timer persistence contains an invalid timer");
    if (seen.has(parsed.data.kind)) throw new TypeError(`Duplicate ${parsed.data.kind} timer`);
    seen.add(parsed.data.kind);
  }
}

function assertFiniteTime(value: number): void {
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError("Clock time must be a nonnegative finite number");
}

function nonnegativeDuration(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError(`${name} duration must be nonnegative and finite`);
  return Math.round(value);
}

export type { Timer } from "@phasmo/domain";
