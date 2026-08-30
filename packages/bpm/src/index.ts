import type { BpmMeasurement } from "@phasmo/domain";

export const BPM_PACKAGE = "@phasmo/bpm" as const;
export type { BpmMeasurement } from "@phasmo/domain";

export type Unsubscribe = () => void;
export interface Clock {
  now(): number;
}
export const systemClock: Clock = { now: () => Date.now() };

export type AudioSourceKind = "microphone" | "system" | "fixture";
export type BpmErrorCode =
  | "aborted"
  | "adapter-failure"
  | "audio-context-unavailable"
  | "closed"
  | "invalid-audio"
  | "invalid-calibration"
  | "permission-denied"
  | "permission-unavailable"
  | "session-active"
  | "source-unavailable"
  | "output-unavailable"
  | "output-failure"
  | "invalid-output";

export class BpmAnalysisError extends Error {
  readonly name = "BpmAnalysisError";
  constructor(
    readonly code: BpmErrorCode,
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
  }
}
export function isBpmAnalysisError(error: unknown): error is BpmAnalysisError {
  return error instanceof BpmAnalysisError;
}

export interface AudioFrame {
  readonly samples: ArrayLike<number>;
  readonly sampleRate: number;
  readonly timestampMs?: number;
}
export interface AudioSourceHandle {
  readonly kind: AudioSourceKind;
  readonly stream?: unknown;
  subscribe(listener: (frame: AudioFrame) => void): Unsubscribe;
  close(): void | Promise<void>;
}
export interface AudioSourceAdapter {
  open(kind: AudioSourceKind, signal?: AbortSignal): Promise<AudioSourceHandle>;
}

export interface FixtureAudioSourceAdapter extends AudioSourceAdapter {
  emit(frame: AudioFrame): void;
  readonly listenerCount: number;
  readonly closeCount: number;
}

/** In-memory source for unit/integration tests; it never touches a device. */
export function createFixtureAudioSourceAdapter(): FixtureAudioSourceAdapter {
  const listeners = new Set<(frame: AudioFrame) => void>();
  let closeCount = 0;
  return {
    async open(kind, signal) {
      if (kind !== "fixture")
        throw new BpmAnalysisError(
          "source-unavailable",
          "The fixture adapter only supports fixture audio",
        );
      assertNotAborted(signal);
      let closed = false;
      const ownListeners = new Set<(frame: AudioFrame) => void>();
      return {
        kind,
        subscribe(listener) {
          if (closed) throw new BpmAnalysisError("closed", "The fixture source is already closed");
          listeners.add(listener);
          ownListeners.add(listener);
          return () => {
            listeners.delete(listener);
            ownListeners.delete(listener);
          };
        },
        close() {
          if (closed) return;
          closed = true;
          closeCount += 1;
          for (const listener of ownListeners) listeners.delete(listener);
          ownListeners.clear();
        },
      } satisfies AudioSourceHandle;
    },
    emit(frame) {
      for (const listener of [...listeners]) listener(frame);
    },
    get listenerCount() {
      return listeners.size;
    },
    get closeCount() {
      return closeCount;
    },
  };
}

export type AudioSessionState = "idle" | "starting" | "running" | "stopping" | "stopped" | "error";
export interface BpmCalculatorOptions {
  readonly maxTapHistory?: number;
  readonly precision?: number;
  readonly calibrationOffset?: number;
  readonly strideMeters?: number;
}
export interface AudioSessionSnapshot {
  readonly state: AudioSessionState;
  readonly source: AudioSourceKind | null;
  readonly measurement: BpmMeasurement;
  readonly error: BpmAnalysisError | null;
}
export type AudioSessionListener = (snapshot: AudioSessionSnapshot) => void;

export const DEFAULT_PRECISION = 0.01;
export const DEFAULT_MAX_TAP_HISTORY = 16;
/** Calibration reference: 1.7 m/s (normal ghost speed) is 120 BPM. */
export const DEFAULT_STRIDE_METERS = 0.85;
export const MIN_TAP_INTERVAL_MS = 80;

function finitePositive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0)
    throw new BpmAnalysisError("invalid-audio", `${label} must be a finite positive number`);
  return value;
}
function finiteNonNegative(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0)
    throw new BpmAnalysisError("invalid-audio", `${label} must be finite and non-negative`);
  return value;
}
function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new BpmAnalysisError("aborted", "The audio operation was cancelled");
}

function mapMediaError(error: unknown): BpmAnalysisError {
  if (error instanceof BpmAnalysisError) return error;
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return new BpmAnalysisError("permission-denied", "Microphone permission was denied", error);
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return new BpmAnalysisError(
      "source-unavailable",
      "The requested audio source is unavailable",
      error,
    );
  return new BpmAnalysisError("adapter-failure", "The audio source could not be opened", error);
}

/** Permission-aware browser boundary. It only delegates to getUserMedia; no network is used. */
export function createMicrophoneAudioSourceAdapter(
  mediaDevices: Pick<MediaDevices, "getUserMedia"> | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator.mediaDevices,
): AudioSourceAdapter {
  return {
    async open(kind, signal) {
      if (kind !== "microphone")
        throw new BpmAnalysisError(
          "source-unavailable",
          `Audio source '${kind}' is not supported by the microphone adapter`,
        );
      if (!mediaDevices?.getUserMedia)
        throw new BpmAnalysisError(
          "permission-unavailable",
          "Microphone permissions are unavailable in this environment",
        );
      assertNotAborted(signal);
      let stream: MediaStream;
      try {
        stream = await mediaDevices.getUserMedia({ audio: true, video: false });
      } catch (error) {
        throw mapMediaError(error);
      }
      try {
        assertNotAborted(signal);
      } catch (error) {
        for (const track of stream.getTracks()) track.stop();
        throw error;
      }
      const listeners = new Set<(frame: AudioFrame) => void>();
      let closed = false;
      return {
        kind,
        stream,
        subscribe(listener) {
          if (closed) throw new BpmAnalysisError("closed", "The audio source is already closed");
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        close() {
          if (closed) return;
          closed = true;
          listeners.clear();
          for (const track of stream.getTracks()) track.stop();
        },
      } satisfies AudioSourceHandle;
    },
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
}
function rounded(value: number, precision: number): number {
  return Math.round(value / precision) * precision;
}

/** Convert speed (m/s) to BPM using a configurable metres-per-beat stride. */
export function speedToBpm(
  speedMetersPerSecond: number,
  strideMeters = DEFAULT_STRIDE_METERS,
): number {
  finitePositive(speedMetersPerSecond, "speedMetersPerSecond");
  finitePositive(strideMeters, "strideMeters");
  return (speedMetersPerSecond / strideMeters) * 60;
}
/** Convert BPM to speed (m/s) using the same stride. */
export function bpmToSpeed(bpm: number, strideMeters = DEFAULT_STRIDE_METERS): number {
  finitePositive(bpm, "bpm");
  finitePositive(strideMeters, "strideMeters");
  return (bpm / 60) * strideMeters;
}
export const speedToBPM = speedToBpm;
export const BPMToSpeed = bpmToSpeed;

export const SPEED_MODIFIERS = [0.5, 0.75, 1, 1.25, 1.5] as const;
export type SpeedModifier = (typeof SPEED_MODIFIERS)[number];
export function applySpeedModifier(speedMetersPerSecond: number, modifier: number): number {
  finitePositive(speedMetersPerSecond, "speedMetersPerSecond");
  finitePositive(modifier, "modifier");
  return speedMetersPerSecond * modifier;
}
export interface SpeedClassification {
  readonly speedMetersPerSecond: number;
  readonly bpm: number;
  readonly modifier: number;
  readonly band: "slow" | "normal" | "fast" | "very-fast";
}
export function classifySpeed(
  speedMetersPerSecond: number,
  baseSpeed = 1.7,
  strideMeters = DEFAULT_STRIDE_METERS,
): SpeedClassification {
  finitePositive(speedMetersPerSecond, "speedMetersPerSecond");
  finitePositive(baseSpeed, "baseSpeed");
  const modifier = speedMetersPerSecond / baseSpeed;
  const band =
    modifier < 0.75 ? "slow" : modifier < 1.25 ? "normal" : modifier < 1.5 ? "fast" : "very-fast";
  return {
    speedMetersPerSecond,
    bpm: speedToBpm(speedMetersPerSecond, strideMeters),
    modifier,
    band,
  };
}
export interface SpeedVariantOptions {
  readonly lineOfSight?: boolean;
  readonly includeAlternate?: boolean;
}
export function speedVariants(
  speed: { base: number; alternate?: readonly number[]; losAcceleration?: number },
  options: SpeedVariantOptions = {},
): number[] {
  finitePositive(speed.base, "speed.base");
  const variants = [speed.base];
  if (options.includeAlternate)
    for (const value of speed.alternate ?? [])
      variants.push(finitePositive(value, "speed.alternate"));
  if (options.lineOfSight && speed.losAcceleration !== undefined) {
    const acceleration = finiteNonNegative(speed.losAcceleration, "speed.losAcceleration");
    return variants.map((value) => value + acceleration);
  }
  return variants;
}

export function emptyMeasurement(options: BpmCalculatorOptions = {}): BpmMeasurement {
  const precision = options.precision ?? DEFAULT_PRECISION;
  finitePositive(precision, "precision");
  const calibrationOffset = options.calibrationOffset ?? 0;
  if (!Number.isFinite(calibrationOffset))
    throw new BpmAnalysisError("invalid-calibration", "Calibration offset must be finite");
  return { timestamps: [], bpm: null, metersPerSecond: null, precision, calibrationOffset };
}
export function createMeasurement(
  timestamps: readonly number[],
  options: BpmCalculatorOptions = {},
): BpmMeasurement {
  const maxTapHistory = options.maxTapHistory ?? DEFAULT_MAX_TAP_HISTORY;
  if (!Number.isInteger(maxTapHistory) || maxTapHistory < 2)
    throw new BpmAnalysisError("invalid-audio", "maxTapHistory must be an integer of at least 2");
  const precision = options.precision ?? DEFAULT_PRECISION;
  finitePositive(precision, "precision");
  const calibrationOffset = options.calibrationOffset ?? 0;
  if (!Number.isFinite(calibrationOffset))
    throw new BpmAnalysisError("invalid-calibration", "Calibration offset must be finite");
  const strideMeters = options.strideMeters ?? DEFAULT_STRIDE_METERS;
  finitePositive(strideMeters, "strideMeters");
  const values = timestamps.map((timestamp) => finiteNonNegative(timestamp, "timestamp"));
  for (let i = 1; i < values.length; i += 1)
    if (values[i]! <= values[i - 1]!)
      throw new BpmAnalysisError("invalid-audio", "Tap timestamps must be strictly increasing");
  const limited = values.slice(-maxTapHistory);
  if (limited.length < 2)
    return { timestamps: limited, bpm: null, metersPerSecond: null, precision, calibrationOffset };
  const intervals = limited.slice(1).map((value, i) => value - limited[i]!);
  if (intervals.some((interval) => interval < MIN_TAP_INTERVAL_MS))
    throw new BpmAnalysisError(
      "invalid-audio",
      `Tap intervals must be at least ${MIN_TAP_INTERVAL_MS}ms`,
    );
  const bpm = rounded(60_000 / median(intervals), precision);
  const metersPerSecond = rounded(bpmToSpeed(bpm, strideMeters) + calibrationOffset, precision);
  if (metersPerSecond <= 0) {
    throw new BpmAnalysisError(
      "invalid-calibration",
      "Calibration offset must leave a positive measured speed",
    );
  }
  return {
    timestamps: limited,
    bpm,
    metersPerSecond,
    precision,
    calibrationOffset,
  };
}

export class BpmCalculator {
  private timestamps: number[] = [];
  constructor(
    private readonly options: BpmCalculatorOptions = {},
    private readonly clock: Clock = systemClock,
  ) {
    emptyMeasurement(options);
  }
  tap(timestampMs = this.clock.now()): BpmMeasurement {
    finiteNonNegative(timestampMs, "timestampMs");
    if (this.timestamps.length && timestampMs <= this.timestamps[this.timestamps.length - 1]!)
      throw new BpmAnalysisError("invalid-audio", "Tap timestamps must be strictly increasing");
    this.timestamps.push(timestampMs);
    const max = this.options.maxTapHistory ?? DEFAULT_MAX_TAP_HISTORY;
    if (this.timestamps.length > max) this.timestamps = this.timestamps.slice(-max);
    return this.measurement;
  }
  reset(): void {
    this.timestamps = [];
  }
  get measurement(): BpmMeasurement {
    return createMeasurement(this.timestamps, this.options);
  }
}

export interface AudioAnalyzerOptions {
  readonly threshold?: number;
  readonly refractoryMs?: number;
  readonly calculator?: BpmCalculator;
  readonly clock?: Clock;
}
export class AudioBpmAnalyzer {
  private readonly threshold: number;
  private readonly refractoryMs: number;
  private readonly calculator: BpmCalculator;
  private readonly clock: Clock;
  private lastOnset = Number.NEGATIVE_INFINITY;
  constructor(options: AudioAnalyzerOptions = {}) {
    this.threshold = options.threshold ?? 0.35;
    if (!Number.isFinite(this.threshold) || this.threshold <= 0 || this.threshold > 1)
      throw new BpmAnalysisError("invalid-audio", "Audio onset threshold must be in (0, 1]");
    this.refractoryMs = options.refractoryMs ?? MIN_TAP_INTERVAL_MS;
    finiteNonNegative(this.refractoryMs, "refractoryMs");
    this.clock = options.clock ?? systemClock;
    this.calculator = options.calculator ?? new BpmCalculator({}, this.clock);
  }
  ingest(frame: AudioFrame): BpmMeasurement {
    finitePositive(frame.sampleRate, "sampleRate");
    if (!frame.samples || frame.samples.length === 0)
      throw new BpmAnalysisError("invalid-audio", "Audio frame contains no samples");
    let peak = 0;
    for (let i = 0; i < frame.samples.length; i += 1) {
      const sample = frame.samples[i]!;
      if (!Number.isFinite(sample))
        throw new BpmAnalysisError("invalid-audio", "Audio frame contains a non-finite sample");
      if (sample < -1 || sample > 1)
        throw new BpmAnalysisError("invalid-audio", "Audio samples must be normalized to -1..1");
      peak = Math.max(peak, Math.abs(sample));
    }
    const timestamp = frame.timestampMs ?? this.clock.now();
    finiteNonNegative(timestamp, "frame.timestampMs");
    if (peak >= this.threshold && timestamp - this.lastOnset >= this.refractoryMs) {
      this.lastOnset = timestamp;
      return this.calculator.tap(timestamp);
    }
    return this.measurement;
  }
  reset(): void {
    this.lastOnset = Number.NEGATIVE_INFINITY;
    this.calculator.reset();
  }
  tap(timestampMs: number): BpmMeasurement {
    return this.calculator.tap(timestampMs);
  }
  get measurement(): BpmMeasurement {
    return this.calculator.measurement;
  }
}

export class BpmAudioSession {
  private readonly clock: Clock;
  private readonly analyzer: AudioBpmAnalyzer;
  private readonly listeners = new Set<AudioSessionListener>();
  private sourceHandle: AudioSourceHandle | null = null;
  private unsubscribeFrames: Unsubscribe | null = null;
  private startController: AbortController | null = null;
  private state: AudioSessionState = "idle";
  private error: BpmAnalysisError | null = null;
  private source: AudioSourceKind | null = null;

  constructor(
    private readonly adapter: AudioSourceAdapter,
    options: {
      readonly source?: AudioSourceKind;
      readonly clock?: Clock;
      readonly maxTapHistory?: number;
      readonly precision?: number;
      readonly calibrationOffset?: number;
      readonly onsetThreshold?: number;
    } = {},
  ) {
    this.clock = options.clock ?? systemClock;
    this.source = options.source ?? null;
    const calculatorOptions: {
      maxTapHistory?: number;
      precision?: number;
      calibrationOffset?: number;
    } = {};
    if (options.maxTapHistory !== undefined)
      calculatorOptions.maxTapHistory = options.maxTapHistory;
    if (options.precision !== undefined) calculatorOptions.precision = options.precision;
    if (options.calibrationOffset !== undefined)
      calculatorOptions.calibrationOffset = options.calibrationOffset;
    const analyzerOptions: { threshold?: number; clock: Clock; calculator: BpmCalculator } = {
      clock: this.clock,
      calculator: new BpmCalculator(calculatorOptions, this.clock),
    };
    if (options.onsetThreshold !== undefined) analyzerOptions.threshold = options.onsetThreshold;
    this.analyzer = new AudioBpmAnalyzer({
      ...analyzerOptions,
    });
  }

  get snapshot(): AudioSessionSnapshot {
    return {
      state: this.state,
      source: this.source,
      measurement: this.analyzer.measurement,
      error: this.error,
    };
  }

  subscribe(listener: AudioSessionListener): Unsubscribe {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  async start(kind: AudioSourceKind = this.source ?? "microphone"): Promise<AudioSessionSnapshot> {
    if (this.state === "starting" || this.state === "running")
      throw new BpmAnalysisError("session-active", "An audio session is already active");
    await this.cleanup();
    this.error = null;
    this.source = kind;
    this.analyzer.reset();
    this.state = "starting";
    this.emit();
    const controller = new AbortController();
    this.startController = controller;
    try {
      const handle = await this.adapter.open(kind, controller.signal);
      assertNotAborted(controller.signal);
      this.sourceHandle = handle;
      this.unsubscribeFrames = handle.subscribe((frame) => {
        if (this.state !== "running") return;
        try {
          this.analyzer.ingest(frame);
          this.emit();
        } catch (error) {
          this.fail(error);
        }
      });
      this.state = "running";
      this.emit();
      return this.snapshot;
    } catch (error) {
      await this.cleanup();
      this.error =
        error instanceof BpmAnalysisError
          ? error
          : new BpmAnalysisError("adapter-failure", "Audio session failed", error);
      this.state = this.error.code === "aborted" ? "stopped" : "error";
      this.emit();
      throw this.error;
    } finally {
      if (this.startController === controller) this.startController = null;
    }
  }

  async stop(): Promise<AudioSessionSnapshot> {
    if (this.state === "idle" || this.state === "stopped") return this.snapshot;
    this.state = "stopping";
    this.emit();
    this.startController?.abort();
    await this.cleanup();
    this.state = "stopped";
    this.emit();
    return this.snapshot;
  }

  tap(timestampMs = this.clock.now()): AudioSessionSnapshot {
    if (this.state !== "running")
      throw new BpmAnalysisError("closed", "Audio session is not running");
    this.analyzer.tap(timestampMs);
    this.emit();
    return this.snapshot;
  }

  reset(): AudioSessionSnapshot {
    this.analyzer.reset();
    this.error = null;
    this.emit();
    return this.snapshot;
  }

  async dispose(): Promise<void> {
    await this.stop();
    this.listeners.clear();
  }

  private fail(error: unknown): void {
    this.error =
      error instanceof BpmAnalysisError
        ? error
        : new BpmAnalysisError("invalid-audio", "Audio analysis failed", error);
    this.state = "error";
    void this.cleanup();
    this.emit();
  }

  private async cleanup(): Promise<void> {
    this.unsubscribeFrames?.();
    this.unsubscribeFrames = null;
    const handle = this.sourceHandle;
    this.sourceHandle = null;
    if (handle) {
      try {
        await handle.close();
      } catch (error) {
        this.error ??= new BpmAnalysisError(
          "adapter-failure",
          "Audio source cleanup failed",
          error,
        );
      }
    }
  }

  private emit(): void {
    const snapshot = this.snapshot;
    for (const listener of [...this.listeners]) listener(snapshot);
  }
}

export { BpmAudioSession as AudioSession };

export type FootstepSurface = "wood" | "concrete" | "carpet";
export interface GhostSpeedCueOptions {
  readonly speedMetersPerSecond: number;
  readonly surface: FootstepSurface;
  readonly durationMs?: number;
  readonly sampleRate?: number;
}
export interface SynthesizedFootstepCue {
  readonly speedMetersPerSecond: number;
  readonly surface: FootstepSurface;
  readonly durationMs: number;
  readonly sampleRate: number;
  readonly samples: Float32Array;
}

const SURFACE_TONE: Readonly<Record<FootstepSurface, number>> = {
  wood: 1,
  concrete: 0.72,
  carpet: 0.48,
};

/** Generate a deterministic rights-safe cue without files, devices, or network access. */
export function synthesizeFootstepCue(options: GhostSpeedCueOptions): SynthesizedFootstepCue {
  finitePositive(options.speedMetersPerSecond, "speedMetersPerSecond");
  if (!(options.surface in SURFACE_TONE))
    throw new BpmAnalysisError("invalid-output", "Unknown footstep surface");
  const durationMs = options.durationMs ?? 180;
  const sampleRate = options.sampleRate ?? 44_100;
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 2_000)
    throw new BpmAnalysisError("invalid-output", "Footstep duration must be in (0, 2000]ms");
  if (!Number.isInteger(sampleRate) || sampleRate < 8_000 || sampleRate > 96_000)
    throw new BpmAnalysisError("invalid-output", "Footstep sample rate must be 8000..96000Hz");
  const count = Math.max(1, Math.round((durationMs / 1_000) * sampleRate));
  const samples = new Float32Array(count);
  const tone = SURFACE_TONE[options.surface];
  const frequency = 65 + options.speedMetersPerSecond * 18;
  for (let index = 0; index < count; index += 1) {
    const progress = index / count;
    const attack = Math.min(1, progress * 30);
    const release = Math.max(0, 1 - progress) ** 2;
    const phase = index / sampleRate;
    samples[index] =
      (Math.sin(2 * Math.PI * frequency * phase) +
        Math.sin(2 * Math.PI * frequency * 2.01 * phase) * 0.32) *
      attack *
      release *
      tone *
      0.5;
  }
  return { ...options, durationMs, sampleRate, samples };
}

export interface AudioOutputHandle {
  readonly id: string;
  stop(): void | Promise<void>;
  setVolume?(volume: number): void;
  onEnded?(listener: () => void): Unsubscribe;
}
export interface AudioOutputAdapter {
  play(
    cue: SynthesizedFootstepCue,
    options: Readonly<{ volume: number; muted: boolean }>,
    signal?: AbortSignal,
  ): AudioOutputHandle | Promise<AudioOutputHandle>;
  close?(): void | Promise<void>;
}

function outputVolume(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 1)
    throw new BpmAnalysisError("invalid-output", "Audio output volume must be between 0 and 1");
  return value;
}

/** Lifecycle-safe controller for ghost-speed previews and one-shot cues. */
export class GhostSpeedAudioPlayer {
  private readonly active = new Map<string, AudioOutputHandle>();
  private volumeValue: number;
  private mutedValue: boolean;
  private readonly maxConcurrent: number;

  constructor(
    private readonly adapter: AudioOutputAdapter,
    options: Readonly<{ volume?: number; muted?: boolean; maxConcurrent?: number }> = {},
  ) {
    this.volumeValue = outputVolume(options.volume ?? 1);
    this.mutedValue = options.muted ?? false;
    this.maxConcurrent = options.maxConcurrent ?? 4;
    if (!Number.isInteger(this.maxConcurrent) || this.maxConcurrent < 1)
      throw new BpmAnalysisError("invalid-output", "maxConcurrent must be a positive integer");
  }

  get volume(): number {
    return this.volumeValue;
  }
  get muted(): boolean {
    return this.mutedValue;
  }
  get activeCount(): number {
    return this.active.size;
  }

  setVolume(volume: number): void {
    this.volumeValue = outputVolume(volume);
    for (const handle of this.active.values()) handle.setVolume?.(this.volumeValue);
  }

  async setMuted(muted: boolean): Promise<void> {
    this.mutedValue = muted;
    if (muted) await this.stop();
  }

  async play(options: GhostSpeedCueOptions): Promise<AudioOutputHandle | null> {
    const cue = synthesizeFootstepCue(options);
    if (this.mutedValue || this.volumeValue === 0) return null;
    while (this.active.size >= this.maxConcurrent) {
      const oldest = this.active.keys().next().value as string | undefined;
      if (!oldest) break;
      await this.stop(oldest);
    }
    const handle = await this.adapter.play(
      { ...cue, samples: new Float32Array(cue.samples) },
      { volume: this.volumeValue, muted: this.mutedValue },
    );
    if (!handle || typeof handle.stop !== "function")
      throw new BpmAnalysisError("output-failure", "Audio output returned an invalid handle");
    this.active.set(handle.id, handle);
    handle.onEnded?.(() => this.active.delete(handle.id));
    return handle;
  }

  preview(options: GhostSpeedCueOptions): Promise<AudioOutputHandle | null> {
    return this.play(options);
  }

  async stop(id?: string): Promise<void> {
    const handles =
      id === undefined
        ? [...this.active.entries()]
        : this.active.has(id)
          ? [[id, this.active.get(id)!] as const]
          : [];
    for (const [handleId, handle] of handles) {
      this.active.delete(handleId);
      try {
        await handle.stop();
      } catch (error) {
        throw new BpmAnalysisError("output-failure", "Audio output cleanup failed", error);
      }
    }
  }

  async dispose(): Promise<void> {
    await this.stop();
    await this.adapter.close?.();
  }
}

/** Browser Web Audio adapter for synthesized cues; context ownership remains explicit. */
export function createWebAudioOutputAdapter(context?: AudioContext): AudioOutputAdapter {
  let ownedContext: AudioContext | null = null;
  return {
    play(cue, options) {
      const audioContext =
        context ??
        ownedContext ??
        (typeof AudioContext === "function" ? (ownedContext = new AudioContext()) : undefined);
      if (!audioContext) throw new BpmAnalysisError("output-unavailable", "Web Audio is unavailable");
      if (options.muted || options.volume === 0)
        throw new BpmAnalysisError("output-failure", "Muted output must be suppressed by the player");
      try {
        const buffer = audioContext.createBuffer(1, cue.samples.length, cue.sampleRate);
        buffer.getChannelData(0).set(cue.samples);
        const source = audioContext.createBufferSource();
        const gain = audioContext.createGain();
        gain.gain.value = options.volume;
        source.buffer = buffer;
        source.connect(gain);
        gain.connect(audioContext.destination);
        let stopped = false;
        const id = `web-footstep-${Math.random().toString(36).slice(2)}`;
        const endedListeners = new Set<() => void>();
        source.addEventListener("ended", () => {
          for (const listener of [...endedListeners]) listener();
          endedListeners.clear();
          source.disconnect();
          gain.disconnect();
        });
        source.start();
        return {
          id,
          stop() {
            if (stopped) return;
            stopped = true;
            try {
              source.stop();
            } finally {
              endedListeners.clear();
              source.disconnect();
              gain.disconnect();
            }
          },
          setVolume(volume: number) {
            gain.gain.value = outputVolume(volume);
          },
          onEnded(listener: () => void) {
            endedListeners.add(listener);
            return () => endedListeners.delete(listener);
          },
        } satisfies AudioOutputHandle;
      } catch (error) {
        if (error instanceof BpmAnalysisError) throw error;
        throw new BpmAnalysisError("output-failure", "Synthesized cue could not be played", error);
      }
    },
    close() {
      if (!ownedContext) return;
      const closing = ownedContext.close();
      ownedContext = null;
      return closing;
    },
  };
}

export interface FixtureAudioOutputAdapter extends AudioOutputAdapter {
  readonly playCount: number;
  readonly stopCount: number;
  readonly activeCount: number;
  readonly cues: readonly SynthesizedFootstepCue[];
}

/** Deterministic output adapter for tests; no device is touched. */
export function createFixtureAudioOutputAdapter(): FixtureAudioOutputAdapter {
  const handles = new Map<string, AudioOutputHandle>();
  const cues: SynthesizedFootstepCue[] = [];
  let playCount = 0;
  let stopCount = 0;
  return {
    async play(cue) {
      const id = `fixture-footstep-${++playCount}`;
      cues.push({ ...cue, samples: new Float32Array(cue.samples) });
      let stopped = false;
      const handle: AudioOutputHandle = {
        id,
        stop() {
          if (stopped) return;
          stopped = true;
          stopCount += 1;
          handles.delete(id);
        },
      };
      handles.set(id, handle);
      return handle;
    },
    get playCount() {
      return playCount;
    },
    get stopCount() {
      return stopCount;
    },
    get activeCount() {
      return handles.size;
    },
    get cues() {
      return cues;
    },
  };
}

export { GhostSpeedAudioPlayer as GhostSpeedAudioController };
