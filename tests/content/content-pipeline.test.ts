import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ContentValidationError,
  contentSnapshotSchema,
  normalizeContent,
  validateContentSnapshot,
} from "@phasmo/data";

const fixture = JSON.parse(
  readFileSync(resolve(process.cwd(), "content/source/fixture-content.json"), "utf8"),
) as Record<string, unknown>;
const checksum = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

describe("S1 content normalization and runtime validation", () => {
  it("normalizes the fixture source into strict domain snapshots", () => {
    const snapshot = normalizeContent(fixture, checksum(fixture));
    expect(contentSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(snapshot.ghosts[0]?.evidenceIds).toEqual(["spirit-box", "emf-level-5"]);
    expect(snapshot.maps[0]?.floors[0]?.imageAssetId).toBe("map-training-ground");
    expect(snapshot.ghosts[0]?.confirmationTests[0]?.kind).toBe("confirmation");
    expect(snapshot.locales.en["ghost.spirit.name"]).toBe("Spirit");
  });

  it("rejects malformed speed and sanity at the source boundary", () => {
    const malformedSpeed = structuredClone(fixture) as Record<string, unknown>;
    const ghosts = malformedSpeed.ghosts as Array<Record<string, unknown>>;
    ghosts[0] = { ...ghosts[0], speed: { base: 1.7, min: 3, max: 2 } };
    expect(() => normalizeContent(malformedSpeed, "a".repeat(64))).toThrow(ContentValidationError);

    const malformedSanity = structuredClone(fixture) as Record<string, unknown>;
    const sanityGhosts = malformedSanity.ghosts as Array<Record<string, unknown>>;
    sanityGhosts[0] = { ...sanityGhosts[0], hunt_sanity: { min: 101, max: 20 } };
    expect(() => normalizeContent(malformedSanity, "a".repeat(64))).toThrow(ContentValidationError);

    const malformedVersion = structuredClone(fixture) as Record<string, unknown>;
    malformedVersion.schema_version = 0;
    expect(() => normalizeContent(malformedVersion, "a".repeat(64))).toThrow(
      ContentValidationError,
    );
  });

  it("rejects dangling evidence references and duplicate behavior IDs", () => {
    const dangling = normalizeContent(fixture, "b".repeat(64));
    const invalid = structuredClone(dangling) as typeof dangling;
    invalid.ghosts[0]!.evidenceIds = ["missing-evidence"];
    expect(() => validateContentSnapshot(invalid)).toThrow("missing evidence");

    const duplicate = structuredClone(dangling) as typeof dangling;
    duplicate.ghosts[0]!.behaviors = [
      ...duplicate.ghosts[0]!.behaviors,
      duplicate.ghosts[0]!.behaviors[0]!,
    ];
    expect(() => validateContentSnapshot(duplicate)).toThrow("Behavior ID is duplicated");

    const missingFloor = structuredClone(dangling) as typeof dangling;
    missingFloor.maps[0]!.markers[0]!.floorId = "missing-floor";
    expect(() => validateContentSnapshot(missingFloor)).toThrow("missing floor");
  });

  it("normalizes content when optional source fields are omitted", () => {
    const minimal = structuredClone(fixture) as Record<string, unknown>;
    const ghost = (minimal.ghosts as Array<Record<string, unknown>>)[0]!;
    delete ghost.forced_evidence_ids;
    delete ghost.special_evidence_ids;
    delete ghost.icon;
    const speed = ghost.speed as Record<string, unknown>;
    delete speed.alternate;
    delete speed.los_acceleration;
    delete (minimal.maps as Array<Record<string, unknown>>)[0]!.markers;
    (minimal.maps as Array<Record<string, unknown>>)[0]!.markers = [];
    expect(normalizeContent(minimal, "d".repeat(64)).ghosts[0]?.forcedEvidenceIds).toBeUndefined();
  });

  it("rejects locale catalogs that cannot be merged deterministically", () => {
    const snapshot = normalizeContent(fixture, "c".repeat(64));
    const invalid = structuredClone(snapshot) as typeof snapshot;
    delete invalid.locales.es["map.training-ground.name"];
    expect(() => validateContentSnapshot(invalid)).toThrow("same keys");
  });
});
