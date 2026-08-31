import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ghostsJsonSchema } from "@phasmo/data";
import { createGhostsJsonProvider } from "../support/ghosts-json.ts";

const sourcePath = resolve(process.cwd(), "content/source/ghosts.json");
const assetMapPath = resolve(process.cwd(), "assets/ghosts/remote-asset-map.json");

describe("native ghosts.json content", () => {
  it("is the complete source of the ghost journal", async () => {
    const payload = JSON.parse(readFileSync(sourcePath, "utf8")) as unknown;
    expect(ghostsJsonSchema.parse(payload)).toEqual(payload);
    const provider = createGhostsJsonProvider();
    const [rawGhosts, evidences] = await Promise.all([
      provider.getRawGhosts("es"),
      provider.getEvidences("es"),
    ]);
    expect(rawGhosts).toHaveLength(30);
    expect(evidences).toHaveLength(7);
    expect(rawGhosts.some((ghost) => ghost.wiki.confirmation_tests.length > 0)).toBe(true);
  });

  it("contains only local asset references after synchronization", () => {
    const source = readFileSync(sourcePath, "utf8");
    expect(source).not.toMatch(/https?:\/\//u);
    expect(source).toContain("../../assets/ghosts/");
  });

  it("keeps every downloaded remote asset reproducibly mapped to a local file", () => {
    const map = JSON.parse(readFileSync(assetMapPath, "utf8")) as {
      assets: Array<{ localPath: string }>;
      references: number;
    };
    expect(map.assets).toHaveLength(32);
    expect(map.references).toBe(42);
    for (const asset of map.assets) {
      expect(existsSync(resolve(process.cwd(), "content/source", asset.localPath))).toBe(true);
    }
  });
});
