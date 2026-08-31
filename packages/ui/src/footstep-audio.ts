export interface FootstepLoopPort {
  play(url: string): Promise<void> | void;
  stop(): void;
}

export const footstepIntervalMs = (bpm: number): number => {
  if (!Number.isFinite(bpm) || bpm <= 0) throw new Error("BPM must be positive");
  return 60_000 / bpm;
};

export const DEFAULT_FOOTSTEP_PREVIEW_DURATION_MS = 5_000;

/** Schedules the supplied local footstep sample at an arbitrary BPM. */
export class FootstepLoopPlayer {
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private active = new Set<HTMLAudioElement>();

  constructor(private readonly url: string) {}

  play(bpm: number, durationMs = DEFAULT_FOOTSTEP_PREVIEW_DURATION_MS, volume = 1): void {
    const intervalMs = footstepIntervalMs(bpm);
    this.stop();
    const trigger = () => {
      if (typeof Audio !== "function") return;
      const audio = new Audio(this.url);
      audio.volume = Math.max(0, Math.min(1, volume));
      this.active.add(audio);
      const cleanup = () => this.active.delete(audio);
      audio.addEventListener("ended", cleanup, { once: true });
      void audio.play().catch(cleanup);
    };
    trigger();
    this.timer = setInterval(trigger, intervalMs);
    this.stopTimer = setTimeout(
      () => this.stop(),
      Math.max(DEFAULT_FOOTSTEP_PREVIEW_DURATION_MS, durationMs),
    );
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    if (this.stopTimer !== null) clearTimeout(this.stopTimer);
    this.timer = null;
    this.stopTimer = null;
    for (const audio of this.active) {
      audio.pause();
      audio.currentTime = 0;
    }
    this.active.clear();
  }
}
