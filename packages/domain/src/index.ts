export const DOMAIN_PACKAGE = "@phasmo/domain" as const;

export {
  appSettingsSchema,
  audioSettingsSchema,
  footstepSurfaceSchema,
  bpmMeasurementSchema,
  contentVersionSchema,
  catalogProvenanceSchema,
  catalogSourceSchema,
  difficultySchema,
  difficultyModeSchema,
  evidenceKindSchema,
  evidenceSchema,
  evidenceStateSchema,
  gameMechanicsSchema,
  ghostAbilitySchema,
  ghostBehaviorSchema,
  ghostSchema,
  ghostSpeedSchema,
  ghostTellSchema,
  ghostTestSchema,
  huntSanitySchema,
  investigationSchema,
  localeSchema,
  mapFloorSchema,
  mapMarkerKindSchema,
  mapMarkerSchema,
  mapSchema,
  overlaySettingsSchema,
  overlayModeSchema,
  panelIdSchema,
  timerKindSchema,
  timerSchema,
  timerStatusSchema,
  hotkeyActionSchema,
  hotkeyActions,
  hotkeySettingsSchema,
} from "./schemas.ts";

export { DomainValidationError, parseDomain } from "./errors.ts";
export type { DomainIssue } from "./errors.ts";
export type {
  AppSettings,
  AudioSettings,
  FootstepSurface,
  BpmMeasurement,
  ContentVersion,
  CatalogProvenance,
  CatalogSource,
  Difficulty,
  Evidence,
  EvidenceKind,
  EvidenceState,
  GameMechanics,
  Ghost,
  GhostAbility,
  GhostBehavior,
  GhostSpeed,
  GhostTell,
  GhostTest,
  HuntSanity,
  HotkeyAction,
  HotkeySettings,
  Investigation,
  Locale,
  Map,
  MapFloor,
  MapMarker,
  OverlaySettings,
  OverlayMode,
  PanelId,
  Timer,
  TimerStatus,
} from "./schemas";

export * from "./layout.ts";

export function cycleEvidenceState(
  state: import("./schemas").EvidenceState,
): import("./schemas").EvidenceState {
  switch (state) {
    case "unknown":
      return "confirmed";
    case "confirmed":
      return "rejected";
    case "rejected":
      return "unknown";
    default:
      return assertNever(state);
  }
}

export function assertNever(value: never): never {
  throw new Error(`Unhandled domain value: ${String(value)}`);
}
