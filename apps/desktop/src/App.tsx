import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { panelIdSchema, type PanelId } from "@phasmo/domain";
import { SettingsStore } from "@phasmo/settings";
import { OverlayApp } from "@phasmo/ui";
import { createOfflineServices } from "./offline-services";
import {
  GlobalShortcutService,
  INTERACTION_RESCUE_EVENT,
  RUNTIME_SHORTCUT_EVENT,
  createTauriShortcutBackend,
  shortcutActions,
  type ShortcutAction,
} from "./native/shortcuts";
import {
  overlayWindowCommands,
  PANEL_WINDOW_STATE_EVENT,
  parsePanelWindowState,
  OverlayWindowController,
  TauriPanelLayoutStore,
  TauriPanelWindowAdapter,
  type PanelWindowState,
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

type PanelStateListener = (event: string, handler: (payload: unknown) => void) => Promise<() => void>;

export const createPanelStateSubscription = (
  subscribe: PanelStateListener = (event, handler) =>
    listen(event, (message) => {
      handler(message.payload);
    }),
) =>
  (handler: (state: PanelWindowState) => void): Promise<() => void> =>
    subscribe(PANEL_WINDOW_STATE_EVENT, (payload) => {
      const state = parsePanelWindowState(payload);
      if (state) handler(state);
    });

export const createRuntimeShortcutSubscription = (
  subscribe: PanelStateListener = (event, handler) =>
    listen(event, (message) => {
      handler(message.payload);
    }),
) =>
  (handler: (action: ShortcutAction) => void): Promise<() => void> =>
    subscribe(RUNTIME_SHORTCUT_EVENT, (payload) => {
      if (typeof payload === "string" && (shortcutActions as readonly string[]).includes(payload))
        handler(payload as ShortcutAction);
    });

export function App() {
  const panelId = nativePanelId();
  const services = useMemo(() => createOfflineServices(), []);
  const windowController = useMemo(() => {
    if (!isTauriRuntime()) return undefined;
    const stateSubscription = createPanelStateSubscription();
    return new OverlayWindowController(
      new TauriPanelWindowAdapter(invoke),
      new TauriPanelLayoutStore(invoke),
      stateSubscription,
    );
  }, []);
  const interactionRescue = useMemo(
    () => (isTauriRuntime() ? createInteractionRescueSubscription() : undefined),
    [],
  );
  // Register configurable keys once from the hidden controller window; panel
  // renderers must not compete for the same native registration.
  const runtimeShortcuts = useMemo(() => {
    if (!isTauriRuntime() || panelId) return undefined;
    return new GlobalShortcutService(createTauriShortcutBackend(invoke));
  }, [panelId]);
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

  useEffect(() => {
    if (!runtimeShortcuts) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const settings = new SettingsStore().load().settings.settings.hotkeys;
    const handlers: Readonly<Record<ShortcutAction, () => void>> = {
      "toggle-overlay": () => void windowController?.toggleOverlay(),
      "toggle-edit-mode": () =>
        void windowController?.setMode(windowController.getMode() === "edit" ? "gameplay" : "edit"),
      "start-stop-hunt": () => {
        const timer = services.timers.getTimer("hunt");
        if (timer?.status === "running" || timer?.status === "paused") services.timers.stopHunt();
        else services.timers.startHunt();
      },
      "start-incense": () => void services.timers.startIncense(),
      "start-cooldown": () => void services.timers.startCooldown(),
      "bpm-tap": () => {
        try {
          services.bpm.tap();
        } catch {
          // BPM panel presents source/session errors; a global key never crashes the shell.
        }
      },
      "reset-bpm": () => void services.bpm.reset(),
    };
    const configured: Readonly<Record<ShortcutAction, string>> = {
      "toggle-overlay": settings.toggleOverlay,
      "toggle-edit-mode": settings.toggleInteraction,
      "start-stop-hunt": settings.startStopHunt,
      "start-incense": settings.startIncense,
      "start-cooldown": settings.startCooldown,
      "bpm-tap": settings.bpmTap,
      "reset-bpm": settings.resetBpm,
    };
    void (async () => {
      try {
        unsubscribe = await createRuntimeShortcutSubscription()((action) => {
          void runtimeShortcuts.dispatch(action).catch(() => undefined);
        });
        for (const action of shortcutActions) {
          if (!active) return;
          await runtimeShortcuts.register(action, configured[action], handlers[action]);
        }
      } catch {
        // Registration conflicts are shown through the existing rescue status path.
      }
    })();
    return () => {
      active = false;
      unsubscribe?.();
      void runtimeShortcuts.clear().catch(() => undefined);
    };
  }, [runtimeShortcuts, services, windowController]);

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
      panelId={panelId}
      // Native setup materializes/configures all four surfaces before any
      // renderer mounts. Renderers only consume and synchronize that state;
      // repeating initialization from the hidden controller races startup.
      ownsWindowLifecycle={false}
    />
  );
}
