import { BpmAudioSession, createFixtureAudioSourceAdapter } from "@phasmo/bpm";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { GhostsJsonDataProvider, MapsJsonDataProvider } from "@phasmo/data";
import { TimerEngine } from "@phasmo/timers";
import { PerformanceMonitor } from "./security/index.ts";
import ghostsPayload from "../../../content/source/ghosts.json";
import maps from "../../../content/source/maps.json";

const provider = new GhostsJsonDataProvider(ghostsPayload);
const mapsProvider = new MapsJsonDataProvider(maps);

export function createOfflineServices() {
  const performance = new PerformanceMonitor();
  return {
    provider,
    timers: new TimerEngine(),
    bpm: new BpmAudioSession(createFixtureAudioSourceAdapter()),
    maps: mapsProvider,
    performance,
    loadCandidateEngine: () =>
      performance.measureAsync("startup", () => CandidateEngine.fromProvider(provider)),
  };
}
