export const UI_PACKAGE = "@phasmo/ui" as const;
export { FoundationShell } from "./FoundationShell";
export {
  OverlayApp,
  resolveEscapeAction,
  type EscapeAction,
  type OverlayPanelState,
  type AltInteractionSubscription,
  type LayoutPersistence,
  type OverlayServices,
  type OverlayWindowPort,
  type TimerRenderClock,
} from "./OverlayApp";
export {
  DEFAULT_FOOTSTEP_PREVIEW_DURATION_MS,
  FootstepLoopPlayer,
  footstepIntervalMs,
  type FootstepLoopPort,
} from "./footstep-audio";
