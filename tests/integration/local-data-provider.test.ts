import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DataProviderError,
  LocalDataProvider,
  type ContentSnapshot,
  type PhasmoDataProvider,
} from "@phasmo/data";

const snapshotJson = readFileSync(
  resolve(process.cwd(), "content/snapshots/normalized-content.json"),
  "utf8",
);

describe("S3 LocalDataProvider offline contract", () => {
  it("[TR-176][TR-177][TR-178][TR-179][TR-180][TR-181][TR-182] serves every domain query from the validated local snapshot", async () => {
    const provider = LocalDataProvider.fromJson(snapshotJson);
    const contract: PhasmoDataProvider = provider;
    const [ghosts, evidences, maps, mechanics, version, locale] = await Promise.all([
      contract.getGhosts("en"),
      contract.getEvidences("es"),
      contract.getMaps("en"),
      contract.getMechanics(),
      contract.getContentVersion(),
      contract.getLocaleCatalog("es"),
    ]);

    expect(ghosts).toHaveLength(30);
    expect(ghosts.map((ghost) => ghost.id)).toContain("deildegast");
    expect(evidences.map((evidence) => evidence.id)).toEqual([
      "dots-projector",
      "emf-level-5",
      "freezing-temperatures",
      "ghost-orbs",
      "ghost-writing",
      "spirit-box",
      "ultraviolet",
    ]);
    expect(maps).toHaveLength(13);
    expect(mechanics.evidenceCountByDifficulty).toMatchObject({ nightmare: 2, insanity: 0 });
    expect(mechanics.timerReference.cooldownMs.demon).toBe(20_000);
    expect(version.sourceVersion).toBe("spanish-investigation-2026.08.29");
    expect(locale["ghost.spirit.name"]).toBe("Espíritu");
    await expect(provider.getCatalogProvenance()).resolves.toMatchObject({
      catalogId: "phasmo-es-local-2026-08",
      confidence: "medium",
    });

    expect((await provider.getGhostById("spirit", "en"))?.id).toBe("spirit");
    expect(await provider.getGhostById("missing", "en")).toBeUndefined();
    expect((await provider.getEvidenceById("spirit-box", "en"))?.id).toBe("spirit-box");
    expect(await provider.getEvidenceById("missing", "en")).toBeUndefined();
    expect((await provider.getMapById("training-ground", "es"))?.id).toBe("training-ground");
    expect(await provider.getMapById("missing", "es")).toBeUndefined();
  });

  it("[TR-182] keeps query ordering stable and protects the snapshot from caller mutation", async () => {
    const raw = JSON.parse(snapshotJson) as ContentSnapshot;
    raw.evidences.reverse();
    const provider = new LocalDataProvider(raw);
    const first = await provider.getEvidences("en");
    first[0]!.name.en = "mutated";
    first.reverse();
    const second = await provider.getEvidences("en");
    expect(second.map((evidence) => evidence.id)).toEqual([
      "dots-projector",
      "emf-level-5",
      "freezing-temperatures",
      "ghost-orbs",
      "ghost-writing",
      "spirit-box",
      "ultraviolet",
    ]);
    expect(second[0]!.name.en).toBe("D.O.T.S. Projector");
  });

  it("[TR-180][TR-184] maps malformed JSON and invalid snapshots to typed provider errors", () => {
    expect(() => LocalDataProvider.fromJson("not-json")).toThrowError(DataProviderError);
    try {
      LocalDataProvider.fromJson("not-json");
    } catch (error) {
      expect(error).toMatchObject({ code: "snapshot-invalid" });
    }

    const malformed = JSON.parse(snapshotJson) as Record<string, unknown>;
    delete malformed.ghosts;
    try {
      new LocalDataProvider(malformed);
      expect.fail("Expected malformed snapshot to be rejected");
    } catch (error) {
      expect(error).toBeInstanceOf(DataProviderError);
      expect(error).toMatchObject({ code: "snapshot-invalid" });
    }
  });

  it("[TR-183][TR-185] loads through a local loader, falls back to en, reports unavailable data, and performs no network access", async () => {
    let networkCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      networkCalls += 1;
      throw new Error("Network access is forbidden in S3 provider tests");
    }) as typeof fetch;
    try {
      const provider = await LocalDataProvider.fromLoader(() => snapshotJson);
      expect((await provider.getContentVersion()).payloadSha256).toMatch(/^[a-f0-9]{64}$/);
      await expect(
        LocalDataProvider.fromLoader(async () => {
          throw new Error("fixture unavailable");
        }),
      ).rejects.toMatchObject({ code: "snapshot-unavailable" });
      expect(networkCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("[TR-183] falls back to English for an unsupported locale", async () => {
    const provider = LocalDataProvider.fromJson(snapshotJson);
    await expect(provider.getLocaleCatalog("fr" as unknown as "en")).resolves.toMatchObject({
      "ghost.spirit.name": "Spirit",
    });
  });
});
