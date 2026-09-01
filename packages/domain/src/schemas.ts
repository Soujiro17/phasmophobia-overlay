import { z } from "zod";

const id = z.string().trim().min(1);
const text = z.string().trim().min(1);
const localizedText = z.object({ en: text, es: text }).strict();
const percentage = z.number().finite().min(0).max(100);

/** Stable IDs for the native windows that make up the non-blocking overlay. */
export const panelIdSchema = z.enum([
  "evidence",
  "timer-hunt",
  "timer-incense",
  "timer-cooldown",
  "bpm",
  "controls",
  "maps",
]);
export type PanelId = z.infer<typeof panelIdSchema>;

/** The app-level input mode; native windows are hit-testable only in edit mode. */
export const overlayModeSchema = z.enum(["edit", "gameplay"]);
export type OverlayMode = z.infer<typeof overlayModeSchema>;

export const localeSchema = z.enum(["en", "es"]);
export type Locale = z.infer<typeof localeSchema>;

export const evidenceStateSchema = z.enum(["unknown", "confirmed", "rejected"]);
export type EvidenceState = z.infer<typeof evidenceStateSchema>;

export const evidenceKindSchema = z.enum(["standard", "forced", "special"]);
export type EvidenceKind = z.infer<typeof evidenceKindSchema>;
export const evidenceSchema = z
  .object({
    id,
    name: localizedText,
    kind: evidenceKindSchema,
    icon: id.optional(),
  })
  .strict();
export type Evidence = z.infer<typeof evidenceSchema>;

export const ghostSpeedSchema = z
  .object({
    base: z.number().finite().positive(),
    min: z.number().finite().positive(),
    max: z.number().finite().positive(),
    alternate: z.array(z.number().finite().positive()).optional(),
    losAcceleration: z.number().finite().nonnegative().optional(),
    hasLos: z.boolean().optional(),
  })
  .strict()
  .refine((speed) => speed.min <= speed.max, {
    message: "Ghost speed min must be less than or equal to max",
    path: ["min"],
  });
export type GhostSpeed = z.infer<typeof ghostSpeedSchema>;

export const huntSanitySchema = z
  .object({
    min: percentage,
    max: percentage,
    special: z.object({ min: percentage, max: percentage }).strict().optional(),
  })
  .strict()
  .refine((range) => range.min <= range.max, {
    message: "Hunt sanity min must be less than or equal to max",
    path: ["min"],
  })
  .refine((range) => !range.special || range.special.min <= range.special.max, {
    message: "Special hunt sanity min must be less than or equal to max",
    path: ["special", "min"],
  });
export type HuntSanity = z.infer<typeof huntSanitySchema>;

export const ghostBehaviorSchema = z
  .object({ id, name: localizedText, description: localizedText })
  .strict();
export type GhostBehavior = z.infer<typeof ghostBehaviorSchema>;

export const ghostTellSchema = z
  .object({ id, name: localizedText, description: localizedText })
  .strict();
export type GhostTell = z.infer<typeof ghostTellSchema>;

const confirmationTestSchema = z
  .object({ kind: z.literal("confirmation"), id, description: localizedText })
  .strict();
const eliminationTestSchema = z
  .object({ kind: z.literal("elimination"), id, description: localizedText })
  .strict();
export const ghostTestSchema = z.discriminatedUnion("kind", [
  confirmationTestSchema,
  eliminationTestSchema,
]);
export type GhostTest = z.infer<typeof ghostTestSchema>;

export const ghostAbilitySchema = z
  .object({ id, name: localizedText, description: localizedText })
  .strict();
export type GhostAbility = z.infer<typeof ghostAbilitySchema>;

const uniqueIds = (values: readonly string[]) => new Set(values).size === values.length;
const ids = z.array(id).refine(uniqueIds, { message: "IDs must be unique" });

export const ghostSchema = z
  .object({
    id,
    name: localizedText,
    evidenceIds: ids.min(1),
    forcedEvidenceIds: ids.optional(),
    specialEvidenceIds: ids.optional(),
    speed: ghostSpeedSchema,
    huntSanity: huntSanitySchema,
    abilities: z.array(ghostAbilitySchema),
    behaviors: z.array(ghostBehaviorSchema),
    tells: z.array(ghostTellSchema),
    confirmationTests: z.array(confirmationTestSchema),
    eliminationTests: z.array(eliminationTestSchema),
    tips: z.array(localizedText),
    icon: id.optional(),
  })
  .strict();
export type Ghost = z.infer<typeof ghostSchema>;

export const difficultyModeSchema = z.enum([
  "amateur",
  "intermediate",
  "professional",
  "nightmare",
  "insanity",
  "custom",
]);
export const difficultySchema = z
  .object({
    mode: difficultyModeSchema,
    evidenceCount: z.number().int().min(0).max(3),
    forcedEvidenceIds: ids,
    specialEvidenceIds: ids,
    zeroEvidence: z.boolean(),
  })
  .strict();
export type Difficulty = z.infer<typeof difficultySchema>;

export const investigationSchema = z
  .object({
    locale: localeSchema,
    evidence: z.record(z.string(), evidenceStateSchema),
    difficulty: difficultySchema,
    observations: z.array(id),
    selectedGhostId: id.nullable(),
  })
  .strict();
export type Investigation = z.infer<typeof investigationSchema>;

export const mapMarkerKindSchema = z.enum([
  "you-are-here",
  "room",
  "cursed-object",
  "hiding-spot",
  "loop-spot",
  "ghost-room",
  "favorite-hiding-place",
]);
export const mapMarkerSchema = z
  .object({
    id,
    kind: mapMarkerKindSchema,
    label: localizedText.optional(),
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
    floorId: id,
  })
  .strict();
export type MapMarker = z.infer<typeof mapMarkerSchema>;

export const mapFloorSchema = z
  .object({
    id,
    name: localizedText,
    imageAssetId: id,
    width: z.number().positive(),
    height: z.number().positive(),
  })
  .strict();
export type MapFloor = z.infer<typeof mapFloorSchema>;

export const mapSchema = z
  .object({
    id,
    name: localizedText,
    size: z.enum(["small", "medium", "large"]),
    floors: z.array(mapFloorSchema).min(1),
    markers: z.array(mapMarkerSchema),
  })
  .strict();
export type Map = z.infer<typeof mapSchema>;

export const timerStatusSchema = z.enum(["idle", "running", "paused", "completed"]);
export type TimerStatus = z.infer<typeof timerStatusSchema>;
export const timerKindSchema = z.enum(["incense", "hunt", "cooldown"]);
export const timerSchema = z
  .object({
    id,
    kind: timerKindSchema,
    status: timerStatusSchema,
    startedAt: z.number().finite().nonnegative().nullable(),
    pausedAt: z.number().finite().nonnegative().nullable(),
    durationMs: z.number().finite().int().nonnegative(),
  })
  .strict()
  .superRefine((timer, context) => {
    const needsStart =
      timer.status === "running" || timer.status === "paused" || timer.status === "completed";
    if (needsStart && timer.startedAt === null) {
      context.addIssue({
        code: "custom",
        message: "Active or completed timers need startedAt",
        path: ["startedAt"],
      });
    }
    if (timer.status !== "paused" && timer.pausedAt !== null) {
      context.addIssue({
        code: "custom",
        message: "Only paused timers may have pausedAt",
        path: ["pausedAt"],
      });
    }
  });
export type Timer = z.infer<typeof timerSchema>;

export const bpmMeasurementSchema = z
  .object({
    timestamps: z.array(z.number().finite().nonnegative()),
    bpm: z.number().finite().nonnegative().nullable(),
    metersPerSecond: z.number().finite().nonnegative().nullable(),
    precision: z.number().finite().positive(),
    calibrationOffset: z.number().finite(),
  })
  .strict();
export type BpmMeasurement = z.infer<typeof bpmMeasurementSchema>;

export const overlaySettingsSchema = z
  .object({
    opacity: z.number().finite().min(0).max(1),
    scale: z.number().finite().min(0.8).max(1.5),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
    clickThrough: z.boolean(),
  })
  .strict();
export type OverlaySettings = z.infer<typeof overlaySettingsSchema>;

export const hotkeyActions = [
  "toggle-overlay",
  "toggle-edit-mode",
  "hide-evidence",
  "hide-timer-hunt",
  "hide-timer-incense",
  "hide-timer-cooldown",
  "hide-bpm",
  "hide-controls",
  "hide-maps",
  "start-hunt",
  "stop-hunt",
  "reset-hunt",
  "start-incense",
  "stop-incense",
  "reset-incense",
  "start-cooldown",
  "stop-cooldown",
  "reset-cooldown",
  "start-bpm",
  "bpm-tap",
  "stop-bpm",
  "reset-bpm",
] as const;
export const hotkeyActionSchema = z.enum(hotkeyActions);
export type HotkeyAction = z.infer<typeof hotkeyActionSchema>;
export const hotkeySettingsSchema = z
  .object({
    toggleOverlay: id,
    toggleInteraction: id,
    hideEvidence: id,
    hideTimerHunt: id,
    hideTimerIncense: id,
    hideTimerCooldown: id,
    hideBpm: id,
    hideControls: id,
    hideMaps: id,
    startHunt: id,
    stopHunt: id,
    resetHunt: id,
    startIncense: id,
    stopIncense: id,
    resetIncense: id,
    startCooldown: id,
    stopCooldown: id,
    resetCooldown: id,
    startBpm: id,
    bpmTap: id,
    stopBpm: id,
    resetBpm: id,
  })
  .strict()
  .refine(
    (settings) => Object.values(settings).every((shortcut) => shortcut.trim().toUpperCase() !== "CTRL+SHIFT+I"),
    { message: "Ctrl+Shift+I is reserved for interaction rescue" },
  )
  .refine((settings) => new Set(Object.values(settings)).size === Object.values(settings).length, {
    message: "Hotkeys must not be duplicated",
  });
export type HotkeySettings = z.infer<typeof hotkeySettingsSchema>;

export const contentVersionSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    sourceVersion: id,
    extractedAt: z.string().datetime({ offset: true }),
    payloadSha256: z.string().regex(/^[a-f0-9]{64}$/i),
  })
  .strict();
export type ContentVersion = z.infer<typeof contentVersionSchema>;

const themeSchema = z.enum(["dark", "light", "system"]);
const displayModeSchema = z.enum(["windowed", "borderless"]);
export const footstepSurfaceSchema = z.enum(["wood", "concrete", "carpet"]);
export type FootstepSurface = z.infer<typeof footstepSurfaceSchema>;
export const audioSettingsSchema = z
  .object({
    volume: z.number().finite().min(0).max(1),
    footsteps: footstepSurfaceSchema,
    muted: z.boolean(),
    timerAudio: z.boolean(),
  })
  .strict();
export type AudioSettings = z.infer<typeof audioSettingsSchema>;
const timerSettingsSchema = z.object({ autoCooldown: z.boolean() }).strict();

export const appSettingsSchema = z
  .object({
    schemaVersion: z.literal(1),
    locale: localeSchema,
    theme: themeSchema,
    overlay: overlaySettingsSchema,
    hotkeys: hotkeySettingsSchema,
    audio: audioSettingsSchema,
    timers: timerSettingsSchema,
    bpmPrecision: z.number().finite().positive(),
    selectedMapId: id.nullable(),
    displayMode: displayModeSchema,
  })
  .strict();
export type AppSettings = z.infer<typeof appSettingsSchema>;

export const gameMechanicsSchema = z
  .object({
    evidenceLimit: z.number().int().nonnegative(),
    huntSanityRange: huntSanitySchema,
    speedUnit: z.literal("m/s"),
    evidenceCountByDifficulty: z
      .object({
        amateur: z.number().int().min(0).max(3),
        intermediate: z.number().int().min(0).max(3),
        professional: z.number().int().min(0).max(3),
        nightmare: z.number().int().min(0).max(3),
        insanity: z.number().int().min(0).max(3),
      })
      .strict(),
    timerReference: z
      .object({
        incenseMs: z
          .object({
            normal: z.number().int().positive(),
            demon: z.number().int().positive(),
            spirit: z.number().int().positive(),
          })
          .strict(),
        cooldownMs: z
          .object({ normal: z.number().int().positive(), demon: z.number().int().positive() })
          .strict(),
        huntMs: z
          .object({
            amateur: z
              .object({
                small: z.number().int().positive(),
                medium: z.number().int().positive(),
                large: z.number().int().positive(),
              })
              .strict(),
            intermediate: z
              .object({
                small: z.number().int().positive(),
                medium: z.number().int().positive(),
                large: z.number().int().positive(),
              })
              .strict(),
            professional: z
              .object({
                small: z.number().int().positive(),
                medium: z.number().int().positive(),
                large: z.number().int().positive(),
              })
              .strict(),
            nightmare: z
              .object({
                small: z.number().int().positive(),
                medium: z.number().int().positive(),
                large: z.number().int().positive(),
              })
              .strict(),
            insanity: z
              .object({
                small: z.number().int().positive(),
                medium: z.number().int().positive(),
                large: z.number().int().positive(),
              })
              .strict(),
          })
          .strict(),
      })
      .strict(),
    bpmReference: z
      .object({
        referenceSpeedMps: z.number().finite().positive(),
        referenceBpm: z.number().finite().positive(),
        strideMeters: z.number().finite().positive(),
        precision: z.number().finite().positive(),
      })
      .strict(),
  })
  .strict();
export type GameMechanics = z.infer<typeof gameMechanicsSchema>;

export const provenanceConfidenceSchema = z.enum(["high", "medium", "low"]);
export const catalogSourceSchema = z
  .object({
    id,
    name: text,
    retrievedAt: z.string().datetime({ offset: true }),
    scope: text,
    confidence: provenanceConfidenceSchema,
  })
  .strict();
export const catalogProvenanceSchema = z
  .object({
    catalogId: id,
    curatedAt: z.string().datetime({ offset: true }),
    confidence: provenanceConfidenceSchema,
    sources: z.array(catalogSourceSchema).min(1),
    limitations: z.array(localizedText).min(1),
  })
  .strict();
export type CatalogSource = z.infer<typeof catalogSourceSchema>;
export type CatalogProvenance = z.infer<typeof catalogProvenanceSchema>;
