import { BpmAudioSession, createFixtureAudioSourceAdapter } from "@phasmo/bpm";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { LocalDataProvider } from "@phasmo/data";
import { OfflineMapService } from "@phasmo/maps";
import { TimerEngine } from "@phasmo/timers";
import snapshot from "../../../content/snapshots/normalized-content.json";
import assetManifest from "../../../assets-manifest.json";

const provider = new LocalDataProvider(snapshot);

export function createOfflineServices() {
  return {
    provider,
    timers: new TimerEngine(),
    bpm: new BpmAudioSession(createFixtureAudioSourceAdapter()),
    maps: new OfflineMapService(provider, { assetManifest }),
    loadCandidateEngine: () => CandidateEngine.fromProvider(provider),
  };
}
