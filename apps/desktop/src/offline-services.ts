import { BpmAudioSession, createFixtureAudioSourceAdapter } from "@phasmo/bpm";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { LocalDataProvider } from "@phasmo/data";
import { OfflineMapService } from "@phasmo/maps";
import { TimerEngine } from "@phasmo/timers";
import { PerformanceMonitor } from "./security/index.ts";
import snapshot from "../../../content/snapshots/normalized-content.json";
import assetManifest from "../../../assets-manifest.json";

const provider = new LocalDataProvider(snapshot);

export function createOfflineServices() {
  const performance = new PerformanceMonitor();
  return {
    provider,
    timers: new TimerEngine(),
    bpm: new BpmAudioSession(createFixtureAudioSourceAdapter()),
    maps: new OfflineMapService(provider, { assetManifest }),
    performance,
    loadCandidateEngine: () =>
      performance.measureAsync("startup", () => CandidateEngine.fromProvider(provider)),
  };
}
