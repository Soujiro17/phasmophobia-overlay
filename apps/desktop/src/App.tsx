import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { panelIdSchema, type PanelId } from "@phasmo/domain";
import { SettingsStore, type SettingsDocument } from "@phasmo/settings";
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
const SETTINGS_UPDATED_EVENT = "overlay-settings-updated" as const;
const ALT_INTERACTION_EVENT = "overlay-alt-interaction" as const;

const nativePanelId = (): PanelId | undefined => {
  if (typeof window === "undefined") return undefined;
  const candidate = new URLSearchParams(window.location.search).get("panel");
  return panelIdSchema.safeParse(candidate).success ? (candidate as PanelId) : undefined;
};

type InteractionRescueListener = (event: string, handler: () => void) => Promise<() => void>;

type AltInteractionListener = (
  event: string,
  handler: (pressed: boolean) => void,
) => Promise<() => void>;

/** Keep the event name and renderer subscription in one testable seam. */
export const createInteractionRescueSubscription = (
  subscribe: InteractionRescueListener = (event, handler) =>
    listen(event, () => {
      handler();
    }),
) =>
  (handler: () => void): Promise<() => void> =>
    subscribe(INTERACTION_RESCUE_EVENT, handler);

export const createAltInteractionSubscription = (
  subscribe: AltInteractionListener = (event, handler) =>
    listen(event, (message) => {
      if (typeof message.payload === "boolean") handler(message.payload);
    }),
) =>
  (handler: (pressed: boolean) => void): Promise<() => void> =>
    subscribe(ALT_INTERACTION_EVENT, handler);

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
  const altInteraction = useMemo(
    () => (isTauriRuntime() && !panelId ? createAltInteractionSubscription() : undefined),
    [panelId],
  );
  const runtimeShortcutSubscription = useMemo(
    () => (isTauriRuntime() ? createRuntimeShortcutSubscription() : undefined),
    [],
  );
  const settingsChanged = useMemo(
    () =>
      isTauriRuntime()
        ? (_document: SettingsDocument) => {
            void emit(SETTINGS_UPDATED_EVENT);
          }
        : undefined,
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
    let unsubscribeRuntime: (() => void) | undefined;
    let unsubscribeSettings: (() => void) | undefined;
    const handlers = {
      ...Object.fromEntries(shortcutActions.map((action) => [action, () => undefined])),
      "toggle-overlay": () => void windowController?.toggleOverlay(),
      "toggle-edit-mode": () =>
        void windowController?.setMode(windowController.getMode() === "edit" ? "gameplay" : "edit"),
    } as Readonly<Record<ShortcutAction, () => void>>;
    const registerConfiguredShortcuts = async () => {
      if (!active) return;
      const settings = new SettingsStore().load().settings.settings.hotkeys;
      const configured: Readonly<Record<ShortcutAction, string>> = {
        "toggle-overlay": settings.toggleOverlay,
        "toggle-edit-mode": settings.toggleInteraction,
        "hide-evidence": settings.hideEvidence,
        "hide-timer-hunt": settings.hideTimerHunt,
        "hide-timer-incense": settings.hideTimerIncense,
        "hide-timer-cooldown": settings.hideTimerCooldown,
        "hide-bpm": settings.hideBpm,
        "hide-controls": settings.hideControls,
        "hide-maps": settings.hideMaps,
        "toggle-hunt": settings.toggleHunt,
        "reset-hunt": settings.resetHunt,
        "toggle-incense": settings.toggleIncense,
        "reset-incense": settings.resetIncense,
        "toggle-cooldown": settings.toggleCooldown,
        "reset-cooldown": settings.resetCooldown,
        "start-bpm": settings.startBpm,
        "bpm-tap": settings.bpmTap,
        "stop-bpm": settings.stopBpm,
        "reset-bpm": settings.resetBpm,
      };
      await runtimeShortcuts.clear();
      for (const action of shortcutActions) {
        if (!active) return;
        await runtimeShortcuts.register(action, configured[action], handlers[action]);
      }
    };
    let registrationQueue = Promise.resolve();
    const queueRegistration = () => {
      registrationQueue = registrationQueue
        .then(registerConfiguredShortcuts)
        .catch(() => undefined);
    };
    void createRuntimeShortcutSubscription()((action) => {
      void runtimeShortcuts.dispatch(action).catch(() => undefined);
    }).then((cleanup) => {
      if (active) unsubscribeRuntime = cleanup;
      else cleanup();
    });
    void listen(SETTINGS_UPDATED_EVENT, () => queueRegistration())
      .then((cleanup) => {
        if (active) unsubscribeSettings = cleanup;
        else cleanup();
      })
      .catch(() => undefined);
    queueRegistration();
    return () => {
      active = false;
      unsubscribeRuntime?.();
      unsubscribeSettings?.();
      void registrationQueue.then(() => runtimeShortcuts.clear()).catch(() => undefined);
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
        ...(altInteraction ? { altInteraction } : {}),
        ...(runtimeShortcutSubscription ? { runtimeShortcut: runtimeShortcutSubscription } : {}),
        ...(settingsChanged ? { settingsChanged } : {}),
        ...(isTauriRuntime()
          ? {
              interactionRescueStatus: () =>
                invoke<void>(overlayWindowCommands.getInteractionRescueStatus),
            }
          : {}),
      }}
      initialViewMode="panels"
      panelId={panelId}
      // Native setup materializes/configures all seven surfaces before any
      // renderer mounts. Renderers only consume and synchronize that state;
      // repeating initialization from the hidden controller races startup.
      ownsWindowLifecycle={false}
    />
  );
}
