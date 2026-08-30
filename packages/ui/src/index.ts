export const UI_PACKAGE = "@phasmo/ui" as const;
export { FoundationShell } from "./FoundationShell";
export {
  OverlayApp,
  resolveEscapeAction,
  type EscapeAction,
  type OverlayPanelState,
  type LayoutPersistence,
  type OverlayServices,
  type OverlayWindowPort,
  type TimerRenderClock,
} from "./OverlayApp";
