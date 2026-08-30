import { useEffect, useMemo, useState } from "react";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { OverlayApp } from "@phasmo/ui";
import { createOfflineServices } from "./offline-services";

export function App() {
  const services = useMemo(() => createOfflineServices(), []);
  const [candidateEngine, setCandidateEngine] = useState<CandidateEngine | null>(null);

  useEffect(() => {
    let active = true;
    void services.loadCandidateEngine().then((engine) => {
      if (active) setCandidateEngine(engine);
    });
    return () => {
      active = false;
    };
  }, []);

  if (!candidateEngine) {
    return (
      <main className="overlay-app" aria-labelledby="app-title">
        <h1 id="app-title">Phasmo Overlay</h1>
        <p role="status" aria-live="polite">
          Loading local investigation data…
        </p>
        <p className="foundation-status">Foundation shell ready.</p>
      </main>
    );
  }

  return <OverlayApp services={{ ...services, candidateEngine }} />;
}
