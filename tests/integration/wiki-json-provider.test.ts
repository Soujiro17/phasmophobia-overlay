import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { WikiJsonDataError, WikiJsonDataProvider, wikiJsonSchema } from "@phasmo/data";

const sourcePath = resolve(process.cwd(), "content/source/wiki.json");
const source = JSON.parse(readFileSync(sourcePath, "utf8")) as Record<string, string>;

describe("wiki.json offline data contract", () => {
  it("validates and exposes the complete raw dictionary in source order", async () => {
    expect(wikiJsonSchema.parse(source)).toEqual(source);
    const provider = new WikiJsonDataProvider(source);
    const entries = await provider.getEntries();
    expect(entries).toHaveLength(Object.keys(source).length);
    expect(entries[0]).toEqual({ key: "{{wiki_0_evidence}}", value: "0 Evidencias" });
    expect(await provider.getEntry("{{wiki_interaction_range_title}}"))?.toEqual({
      key: "{{wiki_interaction_range_title}}",
      value: "Rangos de interacción",
    });
  });

  it("does not expose mutable provider state", async () => {
    const provider = new WikiJsonDataProvider(source);
    const entries = await provider.getEntries();
    const mutableEntry = entries[0] as { key: string; value: string };
    mutableEntry.key = "changed";
    mutableEntry.value = "changed";
    expect((await provider.getEntries())[0]).toEqual({
      key: "{{wiki_0_evidence}}",
      value: "0 Evidencias",
    });
  });

  it("rejects non-dictionary payloads", () => {
    expect(() => new WikiJsonDataProvider([])).toThrow(WikiJsonDataError);
    expect(() => WikiJsonDataProvider.fromJson("not-json")).toThrow(WikiJsonDataError);
  });
});
