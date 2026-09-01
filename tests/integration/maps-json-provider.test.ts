import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MapsJsonDataError,
  MapsJsonDataProvider,
  mapsJsonSchema,
} from "@phasmo/data";
import maps from "../../content/source/maps.json";

describe("maps.json v2 offline data contract", () => {
  it("keeps the complete source records and only localizes file_url", async () => {
    const source = JSON.parse(readFileSync(resolve(process.cwd(), "content/source/maps.json"), "utf8"));
    expect(mapsJsonSchema.parse(source)).toEqual(source);
    const provider = new MapsJsonDataProvider(source);
    const records = await provider.getMaps();
    expect(records).toHaveLength(25);
    expect(records[0]).toMatchObject({
      id: 2,
      div_id: "edgefield",
      size: "S",
      name: "42 Edgefield Road",
      extra: '{"ppm":22.5}',
      event_url: "",
      category: null,
    });
    expect(records.every((record) => record.file_url.startsWith("../../assets/maps/"))).toBe(true);
  });

  it("returns defensive copies and every local file exists", async () => {
    const provider = new MapsJsonDataProvider(maps);
    const first = await provider.getMaps();
    first[0]!.name = "mutated";
    expect((await provider.getMapByDivId("edgefield"))?.name).toBe("42 Edgefield Road");
    for (const record of await provider.getMaps()) {
      expect(existsSync(resolve(process.cwd(), "content/source", record.file_url))).toBe(true);
    }
  });

  it("rejects records that change the v2 shape", () => {
    const malformed = [{ ...maps[0], category: "house" }];
    expect(() => new MapsJsonDataProvider(malformed)).toThrow(MapsJsonDataError);
  });
});
