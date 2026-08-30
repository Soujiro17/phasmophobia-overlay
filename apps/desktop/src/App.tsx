import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { panelIdSchema, type PanelId } from "@phasmo/domain";
import { OverlayApp } from "@phasmo/ui";
import { createOfflineServices } from "./offline-services";
import { INTERACTION_RESCUE_EVENT } from "./native/shortcuts";
import {
  overlayWindowCommands,
  OverlayWindowController,
  TauriPanelLayoutStore,
  TauriPanelWindowAdapter,
} from "./native/window";

const isTauriRuntime = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const nativePanelId = (): PanelId | undefined => {
  if (typeof window === "undefined") return undefined;
  const candidate = new URLSearchParams(window.location.search).get("panel");
  return panelIdSchema.safeParse(candidate).success ? (candidate as PanelId) : undefined;
};

type InteractionRescueListener = (event: string, handler: () => void) => Promise<() => void>;

/** Keep the event name and renderer subscription in one testable seam. */
export const createInteractionRescueSubscription = (
  subscribe: InteractionRescueListener = (event, handler) =>
    listen(event, () => {
      handler();
    }),
) =>
  (handler: () => void): Promise<() => void> =>
    subscribe(INTERACTION_RESCUE_EVENT, handler);

export function App() {
  const services = useMemo(() => createOfflineServices(), []);
  const windowController = useMemo(() => {
    if (!isTauriRuntime()) return undefined;
    return new OverlayWindowController(
      new TauriPanelWindowAdapter(invoke),
      new TauriPanelLayoutStore(invoke),
    );
  }, []);
  const interactionRescue = useMemo(
    () => (isTauriRuntime() ? createInteractionRescueSubscription() : undefined),
    [],
  );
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

  return (
    <OverlayApp
      services={{
        ...services,
        candidateEngine,
        ...(windowController ? { windowPort: windowController } : {}),
        ...(interactionRescue ? { interactionRescue } : {}),
        ...(isTauriRuntime()
          ? {
              interactionRescueStatus: () =>
                invoke<void>(overlayWindowCommands.getInteractionRescueStatus),
            }
          : {}),
      }}
      initialViewMode="panels"
      panelId={nativePanelId()}
    />
  );
}
