import {
  difficultySchema,
  evidenceSchema,
  evidenceStateSchema,
  ghostSchema,
  localeSchema,
  type Difficulty,
  type Evidence,
  type EvidenceState,
  type Ghost,
  type Locale,
} from "@phasmo/domain";
import { z } from "zod";

export const CANDIDATE_ENGINE_PACKAGE = "@phasmo/candidate-engine" as const;

const id = z.string().trim().min(1);
const finite = z.number().finite();
export const SPEED_OBSERVATION_TOLERANCE_MPS = 0.1 as const;

export const speedObservationSchema = z
  .object({
    kind: z.literal("speed"),
    metersPerSecond: finite.nonnegative(),
  })
  .strict();
export const huntSanityObservationSchema = z
  .object({ kind: z.literal("hunt-sanity"), sanity: finite.min(0).max(100) })
  .strict();
export const losObservationSchema = z
  .object({ kind: z.literal("los"), accelerates: z.boolean() })
  .strict();
export const noLosObservationSchema = z
  .object({ kind: z.literal("no-los"), accelerates: z.boolean() })
  .strict();
export const behaviorObservationSchema = z
  .object({ kind: z.literal("behavior"), behaviorId: id, observed: z.boolean() })
  .strict();
export const confirmationTestObservationSchema = z
  .object({ kind: z.literal("confirmation-test"), testId: id, observed: z.boolean() })
  .strict();
export const eliminationTestObservationSchema = z
  .object({ kind: z.literal("elimination-test"), testId: id, observed: z.boolean() })
  .strict();

export const candidateObservationSchema = z.discriminatedUnion("kind", [
  speedObservationSchema,
  huntSanityObservationSchema,
  losObservationSchema,
  noLosObservationSchema,
  behaviorObservationSchema,
  confirmationTestObservationSchema,
  eliminationTestObservationSchema,
]);
export type CandidateObservation = z.infer<typeof candidateObservationSchema>;

export const candidateEngineStateSchema = z
  .object({
    evidence: z.record(z.string(), evidenceStateSchema),
    observations: z.array(candidateObservationSchema),
    difficulty: difficultySchema,
    locale: localeSchema,
  })
  .strict();
export type CandidateEngineState = z.infer<typeof candidateEngineStateSchema>;

export type CandidateReasonKind =
  | "evidence-confirmed"
  | "evidence-rejected"
  | "evidence-unknown"
  | "forced-evidence"
  | "special-evidence"
  | "evidence-count"
  | "speed-compatible"
  | "speed-incompatible"
  | "hunt-sanity-compatible"
  | "hunt-sanity-incompatible"
  | "los-compatible"
  | "los-incompatible"
  | "behavior-compatible"
  | "behavior-incompatible"
  | "confirmation-compatible"
  | "confirmation-incompatible"
  | "elimination-compatible"
  | "elimination-incompatible"
  | "zero-evidence-mode"
  | "no-conflicts";

export interface CandidateReason {
  readonly kind: CandidateReasonKind;
  readonly outcome: "supports" | "eliminates" | "neutral";
  readonly message: string;
}

export const candidateReasonSchema = z
  .object({
    kind: z.enum([
      "evidence-confirmed",
      "evidence-rejected",
      "evidence-unknown",
      "forced-evidence",
      "special-evidence",
      "evidence-count",
      "speed-compatible",
      "speed-incompatible",
      "hunt-sanity-compatible",
      "hunt-sanity-incompatible",
      "los-compatible",
      "los-incompatible",
      "behavior-compatible",
      "behavior-incompatible",
      "confirmation-compatible",
      "confirmation-incompatible",
      "elimination-compatible",
      "elimination-incompatible",
      "zero-evidence-mode",
      "no-conflicts",
    ]),
    outcome: z.enum(["supports", "eliminates", "neutral"]),
    message: z.string().min(1),
  })
  .strict();

export type CandidateStatus = "candidate" | "confirmed" | "eliminated";

export interface CandidateResult {
  readonly ghost: Ghost;
  readonly ghostId: string;
  readonly status: CandidateStatus;
  readonly compatible: boolean;
  readonly reasons: readonly CandidateReason[];
}

export const candidateResultSchema = z
  .object({
    ghost: ghostSchema,
    ghostId: id,
    status: z.enum(["candidate", "confirmed", "eliminated"]),
    compatible: z.boolean(),
    reasons: z.array(candidateReasonSchema),
  })
  .strict();

export interface CandidateEngineOptions {
  readonly locale?: Locale;
  readonly difficulty?: Difficulty;
}

export interface CandidateCatalogProvider {
  getGhosts(locale: Locale): Promise<Ghost[]>;
  getEvidences(locale: Locale): Promise<Evidence[]>;
}

export type CandidateEngineErrorCode = "invalid-catalog" | "invalid-state" | "unknown-id";

export class CandidateEngineError extends Error {
  readonly code: CandidateEngineErrorCode;
  readonly cause: unknown;

  constructor(code: CandidateEngineErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "CandidateEngineError";
    this.code = code;
    this.cause = cause;
  }
}

const defaultDifficulty: Difficulty = {
  mode: "professional",
  evidenceCount: 3,
  forcedEvidenceIds: [],
  specialEvidenceIds: [],
  zeroEvidence: false,
};

const clone = <T>(value: T): T => structuredClone(value);
const sortById = <T extends { id: string }>(left: T, right: T): number =>
  left.id.localeCompare(right.id);
const hasId = (values: readonly { id: string }[], idValue: string): boolean =>
  values.some((value) => value.id === idValue);
const hasGhostEvidence = (ghost: Ghost, evidenceId: string): boolean =>
  ghost.evidenceIds.includes(evidenceId);

function validateCatalog(ghosts: readonly Ghost[], evidences: readonly Evidence[]): void {
  const ghostResult = z.array(ghostSchema).safeParse(ghosts);
  const evidenceResult = z.array(evidenceSchema).safeParse(evidences);
  if (!ghostResult.success || !evidenceResult.success) {
    throw new CandidateEngineError(
      "invalid-catalog",
      "Candidate catalog failed domain validation",
      {
        ghosts: ghostResult.success ? undefined : ghostResult.error,
        evidences: evidenceResult.success ? undefined : evidenceResult.error,
      },
    );
  }
  const ids = new Set<string>();
  for (const ghost of ghosts) {
    if (ids.has(ghost.id))
      throw new CandidateEngineError("invalid-catalog", `Duplicate ghost ID: ${ghost.id}`);
    ids.add(ghost.id);
  }
  const evidenceIds = new Set<string>();
  for (const evidence of evidences) {
    if (evidenceIds.has(evidence.id)) {
      throw new CandidateEngineError("invalid-catalog", `Duplicate evidence ID: ${evidence.id}`);
    }
    evidenceIds.add(evidence.id);
  }
  for (const ghost of ghosts) {
    for (const referencedId of [
      ...ghost.evidenceIds,
      ...(ghost.forcedEvidenceIds ?? []),
      ...(ghost.specialEvidenceIds ?? []),
    ]) {
      if (!evidenceIds.has(referencedId)) {
        throw new CandidateEngineError(
          "invalid-catalog",
          `Ghost ${ghost.id} references unknown evidence: ${referencedId}`,
        );
      }
    }
  }
}

function validState(value: CandidateEngineState): CandidateEngineState {
  const parsed = candidateEngineStateSchema.safeParse(value);
  if (!parsed.success) {
    throw new CandidateEngineError(
      "invalid-state",
      "Candidate state failed runtime validation",
      parsed.error,
    );
  }
  return parsed.data;
}

export function createInitialCandidateState(
  options: CandidateEngineOptions = {},
): CandidateEngineState {
  const locale = options.locale ?? "en";
  const difficulty = options.difficulty ?? defaultDifficulty;
  const parsedDifficulty = difficultySchema.safeParse(difficulty);
  if (!parsedDifficulty.success) {
    throw new CandidateEngineError(
      "invalid-state",
      "Candidate difficulty failed runtime validation",
      parsedDifficulty.error,
    );
  }
  if (!localeSchema.safeParse(locale).success) {
    throw new CandidateEngineError(
      "invalid-state",
      `Unsupported candidate locale: ${String(locale)}`,
    );
  }
  return { evidence: {}, observations: [], difficulty: clone(parsedDifficulty.data), locale };
}

export function applyEvidence(
  state: CandidateEngineState,
  evidenceId: string,
  evidenceState: EvidenceState,
): CandidateEngineState {
  const parsed = validState(state);
  const parsedState = evidenceStateSchema.safeParse(evidenceState);
  if (!parsedState.success || !id.safeParse(evidenceId).success) {
    throw new CandidateEngineError(
      "invalid-state",
      "Evidence transition is invalid",
      parsedState.success ? undefined : parsedState.error,
    );
  }
  return {
    ...clone(parsed),
    evidence: { ...parsed.evidence, [evidenceId]: parsedState.data },
  };
}

export function applyObservation(
  state: CandidateEngineState,
  observation: CandidateObservation,
): CandidateEngineState {
  const parsed = validState(state);
  const parsedObservation = candidateObservationSchema.safeParse(observation);
  if (!parsedObservation.success) {
    throw new CandidateEngineError(
      "invalid-state",
      "Candidate observation is invalid",
      parsedObservation.error,
    );
  }
  return {
    ...clone(parsed),
    observations: [...parsed.observations, clone(parsedObservation.data)],
  };
}

export function removeObservation(
  state: CandidateEngineState,
  index: number,
): CandidateEngineState {
  const parsed = validState(state);
  if (!Number.isInteger(index) || index < 0 || index >= parsed.observations.length) {
    throw new CandidateEngineError("invalid-state", "Candidate observation index is invalid");
  }
  return {
    ...clone(parsed),
    observations: parsed.observations.filter((_, currentIndex) => currentIndex !== index),
  };
}

export function resetCandidateState(state: CandidateEngineState): CandidateEngineState {
  const parsed = validState(state);
  return {
    evidence: {},
    observations: [],
    difficulty: clone(parsed.difficulty),
    locale: parsed.locale,
  };
}

function reason(
  kind: CandidateReasonKind,
  outcome: CandidateReason["outcome"],
  message: string,
): CandidateReason {
  return { kind, outcome, message };
}

function evaluateEvidence(
  ghost: Ghost,
  state: CandidateEngineState,
  reasons: CandidateReason[],
): boolean {
  if (state.difficulty.zeroEvidence) {
    reasons.push(
      reason(
        "zero-evidence-mode",
        "neutral",
        "Evidence filters are disabled in zero-evidence mode.",
      ),
    );
    return true;
  }
  let compatible = true;
  const confirmedCount = Object.values(state.evidence).filter(
    (value) => value === "confirmed",
  ).length;
  if (confirmedCount > state.difficulty.evidenceCount) {
    reasons.push(
      reason(
        "evidence-count",
        "eliminates",
        "More evidences are confirmed than this difficulty allows.",
      ),
    );
    compatible = false;
  }
  for (const [evidenceId, evidenceState] of Object.entries(state.evidence).sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    if (evidenceState === "unknown") {
      reasons.push(
        reason("evidence-unknown", "neutral", `Evidence ${evidenceId} remains unknown.`),
      );
    } else if (evidenceState === "confirmed") {
      const present = hasGhostEvidence(ghost, evidenceId);
      reasons.push(
        reason(
          "evidence-confirmed",
          present ? "supports" : "eliminates",
          present
            ? `Confirmed evidence ${evidenceId} is present.`
            : `Confirmed evidence ${evidenceId} is absent.`,
        ),
      );
      compatible = compatible && present;
    } else {
      const absent = !hasGhostEvidence(ghost, evidenceId);
      reasons.push(
        reason(
          "evidence-rejected",
          absent ? "supports" : "eliminates",
          absent
            ? `Rejected evidence ${evidenceId} is absent.`
            : `Rejected evidence ${evidenceId} is present.`,
        ),
      );
      compatible = compatible && absent;
    }
  }
  for (const evidenceId of state.difficulty.forcedEvidenceIds) {
    const present = hasGhostEvidence(ghost, evidenceId);
    reasons.push(
      reason(
        "forced-evidence",
        present ? "supports" : "eliminates",
        present
          ? `Forced evidence ${evidenceId} is present.`
          : `Forced evidence ${evidenceId} is absent.`,
      ),
    );
    compatible = compatible && present;
  }
  for (const evidenceId of state.difficulty.specialEvidenceIds) {
    const present = ghost.specialEvidenceIds?.includes(evidenceId) ?? false;
    reasons.push(
      reason(
        "special-evidence",
        present ? "supports" : "eliminates",
        present
          ? `Special evidence ${evidenceId} is present.`
          : `Special evidence ${evidenceId} is absent.`,
      ),
    );
    compatible = compatible && present;
  }
  return compatible;
}

export function evaluateObservation(
  ghost: Ghost,
  observation: CandidateObservation,
): CandidateReason {
  switch (observation.kind) {
    case "speed": {
      const speeds = [
        ghost.speed.base,
        ghost.speed.min,
        ghost.speed.max,
        ...(ghost.speed.alternate ?? []),
      ];
      const compatible = speeds.some(
        (speed) =>
          Math.abs(observation.metersPerSecond - speed) <=
          SPEED_OBSERVATION_TOLERANCE_MPS + Number.EPSILON,
      );
      return reason(
        compatible ? "speed-compatible" : "speed-incompatible",
        compatible ? "supports" : "eliminates",
        compatible
          ? "Observed speed is within a known ghost speed range."
          : "Observed speed is outside every known ghost speed range.",
      );
    }
    case "hunt-sanity": {
      const ranges = [
        ghost.huntSanity,
        ...(ghost.huntSanity.special ? [ghost.huntSanity.special] : []),
      ];
      const compatible = ranges.some(
        (range) => observation.sanity >= range.min && observation.sanity <= range.max,
      );
      return reason(
        compatible ? "hunt-sanity-compatible" : "hunt-sanity-incompatible",
        compatible ? "supports" : "eliminates",
        compatible
          ? "Observed hunt sanity is in a known range."
          : "Observed hunt sanity is outside every known range.",
      );
    }
    case "los": {
      const compatible =
        observation.accelerates ===
        (ghost.speed.losAcceleration !== undefined && ghost.speed.losAcceleration > 0) ||
        ghost.speed.hasLos === true;
      return reason(
        compatible ? "los-compatible" : "los-incompatible",
        compatible ? "supports" : "eliminates",
        compatible
          ? "Line-of-sight acceleration matches."
          : "Line-of-sight acceleration does not match.",
      );
    }
    case "no-los": {
      const compatible =
        observation.accelerates ===
        (ghost.speed.losAcceleration !== undefined && ghost.speed.losAcceleration > 0);
      return reason(
        compatible ? "los-compatible" : "los-incompatible",
        compatible ? "supports" : "eliminates",
        compatible
          ? "No-line-of-sight observation matches."
          : "No-line-of-sight observation does not match.",
      );
    }
    case "behavior": {
      const present =
        ghost.behaviors.some((item) => item.id === observation.behaviorId) ||
        ghost.tells.some((item) => item.id === observation.behaviorId) ||
        ghost.abilities.some((item) => item.id === observation.behaviorId);
      const compatible = observation.observed === present;
      return reason(
        compatible ? "behavior-compatible" : "behavior-incompatible",
        compatible ? "supports" : "eliminates",
        compatible
          ? `Behavior ${observation.behaviorId} matches.`
          : `Behavior ${observation.behaviorId} does not match.`,
      );
    }
    case "confirmation-test": {
      const present = ghost.confirmationTests.some((item) => item.id === observation.testId);
      const compatible = observation.observed === present;
      return reason(
        compatible ? "confirmation-compatible" : "confirmation-incompatible",
        compatible ? "supports" : "eliminates",
        compatible
          ? `Confirmation test ${observation.testId} matches.`
          : `Confirmation test ${observation.testId} does not match.`,
      );
    }
    case "elimination-test": {
      const present = ghost.eliminationTests.some((item) => item.id === observation.testId);
      if (!observation.observed) {
        return reason(
          "elimination-compatible",
          "neutral",
          `Elimination test ${observation.testId} has not been observed.`,
        );
      }
      const compatible = !present;
      return reason(
        compatible ? "elimination-compatible" : "elimination-incompatible",
        compatible ? "supports" : "eliminates",
        compatible
          ? `Elimination test ${observation.testId} is compatible.`
          : `Elimination test ${observation.testId} eliminates this ghost.`,
      );
    }
    default:
      return assertNeverObservation(observation);
  }
}

export function assertNeverObservation(value: never): never {
  throw new CandidateEngineError(
    "invalid-state",
    `Unhandled candidate observation: ${String(value)}`,
  );
}

function evaluateGhost(ghost: Ghost, state: CandidateEngineState): CandidateResult {
  const reasons: CandidateReason[] = [];
  let compatible = evaluateEvidence(ghost, state, reasons);
  for (const observation of state.observations) {
    const observationReason = evaluateObservation(ghost, observation);
    reasons.push(observationReason);
    compatible = compatible && observationReason.outcome !== "eliminates";
  }
  if (reasons.length === 0)
    reasons.push(reason("no-conflicts", "neutral", "No restrictions have been recorded."));
  const allGhostEvidenceConfirmed = ghost.evidenceIds.every(
    (evidenceId) => state.evidence[evidenceId] === "confirmed",
  );
  const status: CandidateStatus = compatible
    ? reasons.some((item) => item.outcome === "supports") &&
      state.observations.length === 0 &&
      allGhostEvidenceConfirmed
      ? "confirmed"
      : "candidate"
    : "eliminated";
  return { ghost: clone(ghost), ghostId: ghost.id, status, compatible, reasons };
}

export class CandidateEngine {
  private readonly ghosts: readonly Ghost[];
  private readonly evidences: readonly Evidence[];

  constructor(ghosts: readonly Ghost[], evidences: readonly Evidence[]) {
    validateCatalog(ghosts, evidences);
    this.ghosts = clone([...ghosts].sort(sortById));
    this.evidences = clone([...evidences].sort(sortById));
  }

  static async fromProvider(
    provider: CandidateCatalogProvider,
    locale: Locale = "en",
  ): Promise<CandidateEngine> {
    const [ghosts, evidences] = await Promise.all([
      provider.getGhosts(locale),
      provider.getEvidences(locale),
    ]);
    return new CandidateEngine(ghosts, evidences);
  }

  initialState(options: CandidateEngineOptions = {}): CandidateEngineState {
    const state = createInitialCandidateState(options);
    return {
      ...state,
      evidence: Object.fromEntries(this.evidences.map((evidence) => [evidence.id, "unknown"])),
    };
  }

  setEvidence(
    state: CandidateEngineState,
    evidenceId: string,
    evidenceState: EvidenceState,
  ): CandidateEngineState {
    if (!hasId(this.evidences, evidenceId))
      throw new CandidateEngineError("unknown-id", `Unknown evidence ID: ${evidenceId}`);
    return applyEvidence(state, evidenceId, evidenceState);
  }

  addObservation(
    state: CandidateEngineState,
    observation: CandidateObservation,
  ): CandidateEngineState {
    return applyObservation(state, observation);
  }

  removeObservation(state: CandidateEngineState, index: number): CandidateEngineState {
    return removeObservation(state, index);
  }

  reset(state: CandidateEngineState): CandidateEngineState {
    const parsed = resetCandidateState(state);
    return {
      ...parsed,
      evidence: Object.fromEntries(this.evidences.map((evidence) => [evidence.id, "unknown"])),
    };
  }

  evaluate(state: CandidateEngineState): CandidateResult[] {
    const parsed = validState(state);
    const knownEvidence = new Set(this.evidences.map((evidence) => evidence.id));
    for (const evidenceId of Object.keys(parsed.evidence)) {
      if (!knownEvidence.has(evidenceId))
        throw new CandidateEngineError("unknown-id", `Unknown evidence ID: ${evidenceId}`);
    }
    for (const evidenceId of [
      ...parsed.difficulty.forcedEvidenceIds,
      ...parsed.difficulty.specialEvidenceIds,
    ]) {
      if (!knownEvidence.has(evidenceId))
        throw new CandidateEngineError(
          "unknown-id",
          `Unknown difficulty evidence ID: ${evidenceId}`,
        );
    }
    return this.ghosts.map((ghost) => evaluateGhost(ghost, parsed));
  }
}

export const candidateEngineState = candidateEngineStateSchema;
