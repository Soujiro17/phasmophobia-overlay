import type { TimerKind } from "@phasmo/timers";

type TimerTone = {
  frequencies: readonly number[];
  oscillator: OscillatorType;
};

const COMPLETION_TONES: Readonly<Record<TimerKind, TimerTone>> = {
  hunt: { frequencies: [220, 330], oscillator: "sawtooth" },
  incense: { frequencies: [660, 880, 660], oscillator: "sine" },
  cooldown: { frequencies: [440, 554.37], oscillator: "square" },
};

const clampVolume = (value: number): number => Math.max(0, Math.min(1, value));

/** Short synthesized cues avoid extra media files and remain available offline. */
export class TimerCompletionSoundPlayer {
  private context: AudioContext | null = null;

  prepare(): void {
    const context = this.getContext();
    if (context?.state === "suspended") void context.resume();
  }

  play(kind: TimerKind, volume: number): void {
    const context = this.getContext();
    if (!context) return;
    if (context.state === "suspended") void context.resume();

    const tone = COMPLETION_TONES[kind];
    const noteDuration = 0.12;
    const gap = 0.045;
    const start = context.currentTime + 0.01;
    const master = context.createGain();
    master.gain.setValueAtTime(clampVolume(volume) * 0.22, start);
    master.connect(context.destination);

    tone.frequencies.forEach((frequency, index) => {
      const noteStart = start + index * (noteDuration + gap);
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = tone.oscillator;
      oscillator.frequency.setValueAtTime(frequency, noteStart);
      envelope.gain.setValueAtTime(0.001, noteStart);
      envelope.gain.exponentialRampToValueAtTime(1, noteStart + 0.015);
      envelope.gain.exponentialRampToValueAtTime(0.001, noteStart + noteDuration);
      oscillator.connect(envelope);
      envelope.connect(master);
      oscillator.start(noteStart);
      oscillator.stop(noteStart + noteDuration + 0.01);
    });

    const end = start + tone.frequencies.length * (noteDuration + gap);
    master.gain.setValueAtTime(clampVolume(volume) * 0.22, end);
    master.gain.linearRampToValueAtTime(0.001, end + 0.04);
    globalThis.setTimeout(() => master.disconnect(), 2500);
  }

  dispose(): void {
    const context = this.context;
    this.context = null;
    if (context) void context.close();
  }

  private getContext(): AudioContext | null {
    if (this.context) return this.context;
    if (typeof AudioContext !== "function") return null;
    this.context = new AudioContext();
    return this.context;
  }
}
