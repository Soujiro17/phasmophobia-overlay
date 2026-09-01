import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  GhostsJsonDataError,
  GhostsJsonDataProvider,
  ghostsJsonSchema,
} from "@phasmo/data";
import { createGhostsJsonProvider } from "../support/ghosts-json.ts";

const sourceJson = readFileSync(resolve(process.cwd(), "content/source/ghosts.json"), "utf8");

describe("ghosts.json offline data contract", () => {
  it("serves the complete raw roster and the candidate-engine projection", async () => {
    const provider = createGhostsJsonProvider();
    const [rawGhosts, ghosts, evidences] = await Promise.all([
      provider.getRawGhosts("en"),
      provider.getGhosts("en"),
      provider.getEvidences("es"),
    ]);

    expect(rawGhosts).toHaveLength(30);
    expect(ghosts).toHaveLength(30);
    expect(ghosts.map((ghost) => ghost.id)).toContain("the-mimic");
    expect(evidences.map((evidence) => evidence.id)).toEqual([
      "dots-projector",
      "emf-level-5",
      "freezing-temperatures",
      "ghost-orbs",
      "ghost-writing",
      "spirit-box",
      "ultraviolet",
    ]);
    expect(rawGhosts.find((ghost) => ghost.ghost === "Poltergeist")?.wiki.confirmation_tests[1]?.image)
      .toHaveLength(4);
    expect(rawGhosts.find((ghost) => ghost.ghost === "Banshee")?.wiki.tells[1]?.data).toContain(
      "../../assets/ghosts/banshee/audio/banshee_scream_new_1.mp3",
    );
  });

  it("validates the native payload and protects callers from mutation", async () => {
    const payload = JSON.parse(sourceJson) as unknown;
    expect(ghostsJsonSchema.parse(payload)).toEqual(payload);
    const provider = new GhostsJsonDataProvider(payload);
    const first = await provider.getRawGhosts("en");
    first[0]!.name = "mutated";
    const second = await provider.getRawGhosts("en");
    expect(second[0]!.name).not.toBe("mutated");
  });

  it("rejects malformed native payloads", () => {
    const malformed = JSON.parse(sourceJson) as Record<string, unknown>;
    delete malformed.ghosts;
    expect(
      () =>
        new GhostsJsonDataProvider(malformed),
    ).toThrow(GhostsJsonDataError);
  });
});
