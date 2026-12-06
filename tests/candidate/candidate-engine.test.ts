import { describe, expect, it } from "vitest";
import {
  CandidateEngine,
  CandidateEngineError,
  applyEvidence,
  applyObservation,
  assertNeverObservation,
  candidateEngineStateSchema,
  candidateResultSchema,
  createInitialCandidateState,
  evaluateObservation,
  removeObservation,
  resetCandidateState,
  type CandidateEngineState,
  type CandidateObservation,
} from "@phasmo/candidate-engine";
import { createGhostsJsonProvider } from "../support/ghosts-json.ts";

const catalogProvider = createGhostsJsonProvider();
const ghosts = await catalogProvider.getGhosts("en");
const evidences = await catalogProvider.getEvidences("en");
const spirit = ghosts.find((ghost) => ghost.id === "spirit")!;
const shade = structuredClone(spirit);
shade.id = "shade";
shade.name = { en: "Shade", es: "Sombra" };
shade.evidenceIds = ["spirit-box"];
delete shade.forcedEvidenceIds;
delete shade.specialEvidenceIds;
shade.speed = { base: 1.4, min: 1.2, max: 1.6 };
shade.huntSanity = { min: 20, max: 30 };
shade.behaviors = [];
shade.tells = [];
shade.abilities = [];
const nearTwoMps = structuredClone(shade);
nearTwoMps.id = "near-two-mps";
nearTwoMps.name = { en: "Near two m/s", es: "Cerca de dos m/s" };
nearTwoMps.speed = { base: 1.7, min: 1.7, max: 1.955 };
const engine = new CandidateEngine([spirit, shade, nearTwoMps], evidences);

const resultFor = (state: CandidateEngineState, id: string) =>
  engine.evaluate(state).find((result) => result.ghostId === id)!;

describe("S4 CandidateEngine deterministic rule boundary", () => {
  it("[TR-186][TR-187][TR-188][TR-189][TR-190][TR-191][TR-192][TR-228][TR-229] models unknown/confirmed/rejected evidence and reset immutably", () => {
    const initial = engine.initialState();
    expect(initial.evidence).toEqual({
      "dots-projector": "unknown",
      "emf-level-5": "unknown",
      "freezing-temperatures": "unknown",
      "ghost-orbs": "unknown",
      "ghost-writing": "unknown",
      "spirit-box": "unknown",
      ultraviolet: "unknown",
    });
    expect(engine.evaluate(initial).every((result) => result.status === "candidate")).toBe(true);

    const confirmed = engine.setEvidence(initial, "spirit-box", "confirmed");
    expect(initial.evidence["spirit-box"]).toBe("unknown");
    expect(resultFor(confirmed, "spirit").compatible).toBe(true);
    expect(
      resultFor(confirmed, "spirit").reasons.some((reason) => reason.kind === "evidence-confirmed"),
    ).toBe(true);
    expect(resultFor(confirmed, "shade").status).toBe("confirmed");

    const allConfirmed = engine.setEvidence(
      engine.setEvidence(confirmed, "emf-level-5", "confirmed"),
      "ghost-writing",
      "confirmed",
    );
    expect(resultFor(allConfirmed, "spirit").status).toBe("confirmed");
    expect(resultFor(allConfirmed, "shade").status).toBe("eliminated");

    const rejected = engine.setEvidence(initial, "spirit-box", "rejected");
    expect(resultFor(rejected, "spirit").status).toBe("eliminated");
    const reset = engine.reset(rejected);
    expect(reset).toEqual(initial);
    expect(rejected.evidence["spirit-box"]).toBe("rejected");
    expect(candidateEngineStateSchema.parse(reset)).toEqual(reset);
  });

  it("[TR-193][TR-194][TR-195][TR-196][TR-197][TR-198][TR-199][TR-200][TR-201][TR-225] applies difficulty, forced, special, nightmare, insanity, custom and zero-evidence rules", () => {
    const nightmare = engine.initialState({
      difficulty: {
        mode: "nightmare",
        evidenceCount: 2,
        forcedEvidenceIds: ["emf-level-5"],
        specialEvidenceIds: [],
        zeroEvidence: false,
      },
    });
    expect(resultFor(nightmare, "spirit").compatible).toBe(true);
    expect(resultFor(nightmare, "shade").status).toBe("eliminated");
    const forcedMissing = engine.initialState({
      difficulty: {
        ...nightmare.difficulty,
        forcedEvidenceIds: ["ghost-writing"],
        specialEvidenceIds: [],
      },
    });
    expect(resultFor(forcedMissing, "shade").status).toBe("eliminated");

    const limited = engine.initialState({
      difficulty: { ...nightmare.difficulty, evidenceCount: 1 },
    });
    const overLimit = engine.setEvidence(
      engine.setEvidence(limited, "spirit-box", "confirmed"),
      "emf-level-5",
      "confirmed",
    );
    expect(
      resultFor(overLimit, "spirit").reasons.some((reason) => reason.kind === "evidence-count"),
    ).toBe(true);
    const insanity = engine.initialState({
      difficulty: {
        mode: "insanity",
        evidenceCount: 0,
        forcedEvidenceIds: [],
        specialEvidenceIds: [],
        zeroEvidence: true,
      },
    });
    const zeroEvidenceWithRejected = engine.setEvidence(insanity, "spirit-box", "rejected");
    expect(resultFor(zeroEvidenceWithRejected, "spirit").compatible).toBe(true);
    expect(resultFor(zeroEvidenceWithRejected, "spirit").reasons[0]?.kind).toBe(
      "zero-evidence-mode",
    );

    const custom = engine.initialState({
      difficulty: {
        mode: "custom",
        evidenceCount: 0,
        forcedEvidenceIds: [],
        specialEvidenceIds: [],
        zeroEvidence: false,
      },
    });
    const customConfirmed = engine.setEvidence(custom, "spirit-box", "confirmed");
    expect(resultFor(customConfirmed, "spirit").status).toBe("eliminated");
  });

  it("[TR-203][TR-204][TR-205][TR-206][TR-207][TR-208][TR-209] filters speed, sanity, LOS, no-LOS, behaviors and tests with explainable reasons", () => {
    const observations: CandidateObservation[] = [
      { kind: "speed", metersPerSecond: 1.7 },
      { kind: "hunt-sanity", sanity: 50 },
      { kind: "los", accelerates: true },
      { kind: "no-los", accelerates: false },
      { kind: "behavior", behaviorId: spirit.tells[0]!.id, observed: true },
      { kind: "behavior", behaviorId: spirit.tells[0]!.id, observed: true },
      { kind: "behavior", behaviorId: spirit.tells[0]!.id, observed: true },
      { kind: "confirmation-test", testId: spirit.confirmationTests[0]!.id, observed: true },
      { kind: "elimination-test", testId: spirit.eliminationTests[0]!.id, observed: false },
    ];
    let state = engine.initialState();
    for (const observation of observations) state = engine.addObservation(state, observation);
    const result = resultFor(state, "spirit");
    expect(result.compatible).toBe(true);
    expect(result.reasons.map((reason) => reason.kind)).toEqual([
      "evidence-unknown",
      "evidence-unknown",
      "evidence-unknown",
      "evidence-unknown",
      "evidence-unknown",
      "evidence-unknown",
      "evidence-unknown",
      "speed-compatible",
      "hunt-sanity-compatible",
      "los-compatible",
      "los-compatible",
      "behavior-compatible",
      "behavior-compatible",
      "behavior-compatible",
      "confirmation-compatible",
      "elimination-compatible",
    ]);

    const outOfRange = engine.addObservation(engine.initialState(), {
      kind: "speed",
      metersPerSecond: 4,
    });
    expect(resultFor(outOfRange, "spirit").status).toBe("eliminated");
    const nearTwo = engine.addObservation(engine.initialState(), {
      kind: "speed",
      metersPerSecond: 2,
    });
    expect(resultFor(nearTwo, "near-two-mps").compatible).toBe(true);
    const nearShadeMax = engine.addObservation(engine.initialState(), {
      kind: "speed",
      metersPerSecond: 1.5,
    });
    expect(resultFor(nearShadeMax, "shade").compatible).toBe(true);
    const outsideSpeedTolerance = engine.addObservation(engine.initialState(), {
      kind: "speed",
      metersPerSecond: 1.71,
    });
    expect(resultFor(outsideSpeedTolerance, "shade").status).toBe("eliminated");
    const sanityOut = engine.addObservation(engine.initialState(), {
      kind: "hunt-sanity",
      sanity: 99,
    });
    expect(resultFor(sanityOut, "spirit").status).toBe("eliminated");
    const noLosMismatch = engine.addObservation(engine.initialState(), {
      kind: "no-los",
      accelerates: true,
    });
    expect(resultFor(noLosMismatch, "spirit").status).toBe("eliminated");
    const behaviorMismatch = engine.addObservation(engine.initialState(), {
      kind: "behavior",
      behaviorId: spirit.tells[0]!.id,
      observed: false,
    });
    expect(resultFor(behaviorMismatch, "spirit").status).toBe("eliminated");
    const missingBehavior = engine.addObservation(engine.initialState(), {
      kind: "behavior",
      behaviorId: "missing-behavior",
      observed: false,
    });
    expect(resultFor(missingBehavior, "spirit").status).toBe("candidate");
    const confirmationMismatch = engine.addObservation(engine.initialState(), {
      kind: "confirmation-test",
      testId: spirit.confirmationTests[0]!.id,
      observed: false,
    });
    expect(resultFor(confirmationMismatch, "spirit").status).toBe("eliminated");
    const eliminationObserved = engine.addObservation(engine.initialState(), {
      kind: "elimination-test",
      testId: spirit.eliminationTests[0]!.id,
      observed: true,
    });
    expect(resultFor(eliminationObserved, "spirit").status).toBe("eliminated");
    const absentElimination = engine.addObservation(engine.initialState(), {
      kind: "elimination-test",
      testId: "missing-test",
      observed: true,
    });
    expect(resultFor(absentElimination, "spirit").status).toBe("candidate");
  });

  it("[TR-210][TR-211][TR-212][TR-213][TR-214][TR-215][TR-216][TR-217][TR-218][TR-219][TR-220][TR-221][TR-222][TR-223][TR-224][TR-226][TR-227][TR-230] is deterministic, replayable, adversarially validated and UI/network independent", () => {
    const statuses: Array<"unknown" | "confirmed" | "rejected"> = [
      "unknown",
      "confirmed",
      "rejected",
    ];
    for (const first of statuses) {
      for (const second of statuses) {
        const state = engine.setEvidence(
          engine.setEvidence(engine.initialState(), "spirit-box", first),
          "emf-level-5",
          second,
        );
        const replay = engine.setEvidence(
          engine.setEvidence(engine.initialState(), "spirit-box", first),
          "emf-level-5",
          second,
        );
        expect(engine.evaluate(state)).toEqual(engine.evaluate(replay));
      }
    }
    const untouched = engine.initialState();
    const observed = applyObservation(untouched, { kind: "speed", metersPerSecond: 1.7 });
    expect(untouched.observations).toEqual([]);
    expect(observed.observations).toHaveLength(1);
    const secondObservation = applyObservation(observed, {
      kind: "hunt-sanity",
      sanity: 50,
    });
    const removed = removeObservation(secondObservation, 0);
    expect(removed.observations).toEqual([{ kind: "hunt-sanity", sanity: 50 }]);
    expect(secondObservation.observations).toHaveLength(2);
    expect(() => engine.removeObservation(secondObservation, 2)).toThrow(
      "observation index is invalid",
    );
    expect(resetCandidateState(observed)).toEqual({
      evidence: {},
      observations: [],
      difficulty: observed.difficulty,
      locale: "en",
    });
    expect(candidateResultSchema.parse(resultFor(observed, "spirit"))).toBeDefined();

    expect(() => engine.setEvidence(untouched, "missing", "confirmed")).toThrowError(
      CandidateEngineError,
    );
    expect(() => engine.evaluate({ ...untouched, evidence: { missing: "confirmed" } })).toThrow(
      "Unknown evidence ID",
    );
    expect(() => applyEvidence(untouched, "", "confirmed")).toThrow(
      "Evidence transition is invalid",
    );
    expect(() => applyEvidence(untouched, "spirit-box", "invalid" as never)).toThrow(
      "Evidence transition is invalid",
    );
    expect(() =>
      applyObservation(untouched, { kind: "speed", metersPerSecond: -1 } as CandidateObservation),
    ).toThrow("Candidate observation is invalid");

    const badCatalog = structuredClone(spirit);
    badCatalog.evidenceIds = ["missing"];
    expect(() => new CandidateEngine([badCatalog], evidences)).toThrow("unknown evidence");
    expect(() => new CandidateEngine([{ id: "invalid" } as never], evidences)).toThrow(
      "failed domain validation",
    );
    expect(() =>
      engine.evaluate({
        ...untouched,
        difficulty: { ...untouched.difficulty, forcedEvidenceIds: ["missing"] },
      }),
    ).toThrow("Unknown difficulty evidence ID");
    expect(() =>
      engine.evaluate({ ...untouched, observations: [{ kind: "invalid" }] as never }),
    ).toThrow("Candidate state failed runtime validation");
    expect(engine.evaluate(createInitialCandidateState())[0]?.reasons[0]?.kind).toBe(
      "no-conflicts",
    );
    expect(() => assertNeverObservation("invalid" as never)).toThrow(
      "Unhandled candidate observation",
    );
    expect(() => evaluateObservation(spirit, "invalid" as never)).toThrow(
      "Unhandled candidate observation",
    );
    expect(() => new CandidateEngine([], [evidences[0]!, evidences[0]!])).toThrow(
      "Duplicate evidence ID",
    );
    expect(() => new CandidateEngine([spirit, spirit], evidences)).toThrow(
      "Duplicate ghost ID",
    );
    expect(() => new CandidateEngine([spirit], [{ id: "bad" } as never])).toThrow(
      "failed domain validation",
    );
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("Candidate engine must not fetch");
    }) as typeof fetch;
    try {
      expect(engine.evaluate(untouched)).toHaveLength(3);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("[TR-177][TR-178][TR-179] accepts the provider contract without coupling to its data origin", async () => {
    const provider = createGhostsJsonProvider();
    const fromProvider = await CandidateEngine.fromProvider(provider, "es");
    expect(fromProvider.evaluate(fromProvider.initialState())).toHaveLength(30);
  });

  it("[TR-200][TR-201] rejects malformed state and difficulty at runtime", () => {
    expect(() => createInitialCandidateState({ difficulty: { mode: "custom" } as never })).toThrow(
      CandidateEngineError,
    );
    expect(() =>
      candidateEngineStateSchema.parse({ evidence: {}, observations: [], difficulty: {} }),
    ).toThrow();
    expect(() => createInitialCandidateState({ locale: "fr" as never })).toThrow(
      "Unsupported candidate locale",
    );
  });
});
