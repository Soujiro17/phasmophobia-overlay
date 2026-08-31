import { BpmAudioSession, createFixtureAudioSourceAdapter } from "@phasmo/bpm";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { GhostsJsonDataProvider } from "@phasmo/data";
import { OfflineMapService } from "@phasmo/maps";
import { TimerEngine } from "@phasmo/timers";
import { type GameMechanics, type Map } from "@phasmo/domain";
import { PerformanceMonitor } from "./security/index.ts";
import ghostsPayload from "../../../content/source/ghosts.json";
import maps from "../../../content/source/maps.json";
import mechanics from "../../../content/source/mechanics.json";
import assetManifest from "../../../assets-manifest.json";

const provider = new GhostsJsonDataProvider(ghostsPayload, {
  maps: maps as Map[],
  mechanics: mechanics as GameMechanics,
});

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
