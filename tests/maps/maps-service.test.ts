import { describe, expect, it } from "vitest";
import { mapMarkerSchema, type Map as DomainMap, type MapMarker } from "@phasmo/domain";
import {
  DEFAULT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  OfflineMapService,
  deserializeMapState,
  floorPixelsToNormalized,
  markerToPixels,
  pixelsToNormalizedCoordinate,
  serializeMapState,
  type MapDataProvider,
} from "@phasmo/maps";
import assetManifest from "../../assets-manifest.json";

function fixtureMaps(): DomainMap[] {
  const maps: DomainMap[] = [{
    id: "training-ground",
    name: { en: "Training Ground", es: "Campo de entrenamiento" },
    size: "small",
    floors: [{
      id: "ground",
      name: { en: "Ground floor", es: "Planta baja" },
      imageAssetId: "map-training-ground",
      width: 1024,
      height: 768,
    }],
    markers: [{
      id: "training-entry",
      kind: "room",
      label: { en: "Entry", es: "Entrada" },
      x: 0.5,
      y: 0.5,
      floorId: "ground",
    }],
  }];
  const map = maps[0]!;
  map.floors.push({
    id: "upper",
    name: { en: "Upper floor", es: "Planta superior" },
    imageAssetId: "map-training-ground",
    width: 2048,
    height: 1536,
  });
  map.markers.push({
    id: "upper-room",
    kind: "room",
    label: { en: "Upper room", es: "Habitación superior" },
    x: 0.25,
    y: 0.75,
    floorId: "upper",
  });
  return maps;
}

function service(mapCatalog: DomainMap[] = fixtureMaps()): OfflineMapService {
  const provider: MapDataProvider = { getMaps: async () => structuredClone(mapCatalog) };
  return new OfflineMapService(provider, { assetManifest });
}

describe("S7 offline maps domain/service", () => {
  it("[TR-392][TR-393][TR-394][TR-400][TR-411] lists deterministic map metadata and local assets", async () => {
    const maps = await service().listMaps("es");
    expect(maps).toHaveLength(1);
    const training = maps.find((map) => map.id === "training-ground")!;
    expect(training.size).toBe("small");
    expect(training.floors.map((floor) => floor.id)).toEqual(["ground", "upper"]);
    expect(await service().getFloorAsset("training-ground", "ground")).toMatchObject({
      id: "map-training-ground",
      type: "map",
      mime: "image/svg+xml",
    });
    training.floors[0]!.name.en = "mutated";
    expect((await service().getFloor("training-ground", "ground")).name.en).toBe("Ground floor");
  });

  it("[TR-412][TR-413] validates IDs and keeps markers tied to their floor", async () => {
    const maps = await service().getMarkers("training-ground");
    expect(maps.map((marker) => marker.id)).toEqual(["training-entry", "upper-room"]);
    expect((await service().getMarkers("training-ground", "upper"))[0]?.id).toBe("upper-room");
    await expect(service().getFloor("training-ground", "missing")).rejects.toMatchObject({
      code: "floor-not-found",
    });
    await expect(service().getMap("missing")).rejects.toMatchObject({ code: "map-not-found" });
    await expect(service().getMap(" ")).rejects.toMatchObject({ code: "invalid-map-id" });
    await expect(service().getMarkers("training-ground", " ")).rejects.toMatchObject({
      code: "invalid-floor-id",
    });
  });

  it("[TR-402][TR-403][TR-404][TR-405][TR-406][TR-407][TR-408] transitions marker state immutably", async () => {
    const maps = service();
    const initial = await maps.openMap("training-ground", "ground");
    const placed = maps.placeMarker(initial, {
      id: "player",
      kind: "you-are-here",
      x: 0.1,
      y: 0.2,
      floorId: "ground",
    });
    expect(initial.markers).toHaveLength(2);
    expect(placed.markers.map((marker) => marker.id)).toContain("player");
    expect(maps.selectMarker(placed, "player").selectedMarkerId).toBe("player");
    expect(maps.selectMarker(placed, null).selectedMarkerId).toBeNull();
    const moved = maps.moveMarker(placed, "player", { x: 0.8, y: 0.9 });
    expect(moved.markers.find((marker) => marker.id === "player")).toMatchObject({
      x: 0.8,
      y: 0.9,
    });
    expect(
      maps.removeMarker(maps.selectMarker(moved, "player"), "player").selectedMarkerId,
    ).toBeNull();
    expect(() =>
      maps.placeMarker(initial, { ...placed.markers.find((marker) => marker.id === "player")! }),
    ).not.toThrow();
    expect(() =>
      maps.placeMarker(placed, { ...placed.markers.find((marker) => marker.id === "player")! }),
    ).toThrowError(expect.objectContaining({ code: "marker-exists" }));
    expect(() => maps.selectMarker(initial, "upper-room")).toThrowError(
      expect.objectContaining({ code: "marker-not-found" }),
    );
    expect(() => maps.moveMarker(initial, "training-entry", { x: -1, y: 0.2 })).toThrowError(
      expect.objectContaining({ code: "invalid-coordinate" }),
    );
    expect(() =>
      maps.placeMarker(initial, {
        ...placed.markers.find((marker) => marker.id === "player")!,
        floorId: "upper",
      }),
    ).toThrowError(expect.objectContaining({ code: "floor-not-found" }));
  });

  it("[TR-413][TR-420] switches floors and maps without mutating selection", async () => {
    const maps = service();
    const initial = await maps.openMap("training-ground", "ground");
    const selected = maps.selectMarker(initial, "training-entry");
    const upper = await maps.switchFloor(selected, "upper");
    expect(upper.floorId).toBe("upper");
    expect(upper.selectedMarkerId).toBeNull();
    expect((await maps.switchFloor(upper, "ground")).floorId).toBe("ground");
    const movedMap = await maps.switchMap(maps.setZoom(selected, 2), "training-ground", "upper");
    expect(movedMap.floorId).toBe("upper");
    expect(movedMap.zoom).toBe(2);
    await expect(maps.switchFloor(initial, "missing")).rejects.toMatchObject({
      code: "floor-not-found",
    });
  });

  it("[TR-395][TR-396][TR-397][TR-398][TR-414][TR-415] clamps viewport operations", async () => {
    const maps = service();
    const initial = await maps.openMap("training-ground", "ground");
    expect(maps.setZoom(initial, -100).zoom).toBe(MIN_ZOOM);
    expect(maps.setZoom(initial, 100).zoom).toBe(MAX_ZOOM);
    const zoomed = maps.setZoom(initial, 3);
    expect(maps.setPan(zoomed, { x: 100, y: -100 }).pan).toEqual({ x: 2, y: -2 });
    expect(maps.panBy(zoomed, { x: 100, y: 100 }).pan).toEqual({ x: 2, y: 2 });
    expect(maps.resetZoom(zoomed)).toMatchObject({ zoom: DEFAULT_ZOOM, pan: { x: 0, y: 0 } });
    expect(maps.zoomBy(initial, 100).zoom).toBe(MAX_ZOOM);
    await expect(maps.fitToScreen(initial, { width: 512, height: 384 })).resolves.toMatchObject({
      zoom: MIN_ZOOM,
      pan: { x: 0, y: 0 },
    });
    await expect(maps.fitToScreen(initial, { width: 4096, height: 3072 })).resolves.toMatchObject({
      zoom: 4,
    });
    expect(() => maps.setZoom(initial, Number.NaN)).toThrowError(
      expect.objectContaining({ code: "invalid-viewport" }),
    );
    expect(() => maps.setPan(initial, { x: Number.NaN, y: 0 })).toThrowError(
      expect.objectContaining({ code: "invalid-viewport" }),
    );
    await expect(maps.fitToScreen(initial, { width: 0, height: 1 })).rejects.toMatchObject({
      code: "invalid-viewport",
    });
  });

  it("[TR-412][TR-416] uses viewport-independent coordinates and deterministic state serialization", async () => {
    const maps = service();
    const floor = await maps.getFloor("training-ground", "ground");
    const marker = (await maps.getMarkers("training-ground", "ground"))[0]!;
    expect(markerToPixels(marker, floor)).toEqual({ x: 512, y: 384 });
    expect(pixelsToNormalizedCoordinate({ x: 512, y: 384 }, floor)).toEqual({ x: 0.5, y: 0.5 });
    expect(floorPixelsToNormalized({ x: 512, y: 384 }, floor)).toEqual({ x: 0.5, y: 0.5 });
    const state = await maps.openMap("training-ground", "ground");
    const serialized = serializeMapState(state);
    expect(deserializeMapState(serialized)).toEqual(state);
    expect(() => deserializeMapState("broken")).toThrowError(
      expect.objectContaining({ code: "state-invalid" }),
    );
    expect(() => maps.markersOnFloor(state, "missing")).not.toThrow();
    expect(maps.markersOnFloor(state, "missing")).toEqual([]);
    expect(() => markerToPixels({ ...marker, x: 2 }, floor)).toThrowError(
      expect.objectContaining({ code: "invalid-coordinate" }),
    );
    expect(() => pixelsToNormalizedCoordinate({ x: -1, y: 0 }, floor)).toThrowError(
      expect.objectContaining({ code: "invalid-coordinate" }),
    );
  });

  it("[TR-400] reports malformed, missing, and invalid local assets", async () => {
    expect(
      () => new OfflineMapService({ getMaps: async () => [] }, { assetManifest: {} }),
    ).toThrowError(expect.objectContaining({ code: "manifest-invalid" }));
    const noAssets = new OfflineMapService({ getMaps: async () => fixtureMaps() });
    await expect(noAssets.listMaps()).rejects.toMatchObject({ code: "asset-missing" });
    const missing = structuredClone(assetManifest) as { assets: Array<Record<string, unknown>> };
    missing.assets = missing.assets.filter((asset) => asset.id !== "map-training-ground");
    await expect(
      new OfflineMapService({ getMaps: async () => fixtureMaps() }, {
        assetManifest: missing,
      }).listMaps(),
    ).rejects.toMatchObject({
      code: "asset-missing",
    });
    const wrongType = structuredClone(assetManifest) as { assets: Array<Record<string, unknown>> };
    wrongType.assets.find((asset) => asset.id === "map-training-ground")!.type = "icon";
    await expect(
      new OfflineMapService({ getMaps: async () => fixtureMaps() }, {
        assetManifest: wrongType,
      }).listMaps(),
    ).rejects.toMatchObject({
      code: "asset-invalid",
    });
  });

  it("[TR-400] wraps unavailable or corrupt provider payloads and never fetches", async () => {
    let networkCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      networkCalls += 1;
      throw new Error("network forbidden");
    }) as typeof fetch;
    try {
      const unavailable: MapDataProvider = {
        getMaps: async () => {
          throw new Error("offline");
        },
      };
      await expect(
        new OfflineMapService(unavailable, { assetManifest }).listMaps(),
      ).rejects.toMatchObject({ code: "data-unavailable" });
      const corrupt: MapDataProvider = { getMaps: async () => [null as unknown as DomainMap] };
      await expect(
        new OfflineMapService(corrupt, { assetManifest }).listMaps(),
      ).rejects.toMatchObject({ code: "map-invalid" });
      expect(networkCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("[TR-416] validates state marker uniqueness and domain marker kinds", () => {
    const marker: MapMarker = { id: "m", kind: "room", x: 0, y: 1, floorId: "ground" };
    expect(mapMarkerSchema.parse(marker)).toEqual(marker);
    const state = {
      mapId: "training-ground",
      floorId: "ground",
      selectedMarkerId: null,
      markers: [marker, marker],
      zoom: 1,
      pan: { x: 0, y: 0 },
    };
    expect(() => serializeMapState(state)).toThrowError(
      expect.objectContaining({ code: "state-invalid" }),
    );
    expect(() =>
      deserializeMapState(
        JSON.stringify({ ...state, markers: [marker], selectedMarkerId: "missing" }),
      ),
    ).toThrowError(expect.objectContaining({ code: "state-invalid" }));
  });

  it("keeps provider and transition aliases equivalent", async () => {
    const maps = service();
    expect(await maps.getMaps()).toHaveLength(1);
    expect((await maps.getMapById("training-ground")).id).toBe("training-ground");
    expect((await maps.getMapFloor("training-ground", "ground")).id).toBe("ground");
    expect((await maps.getMapMarkers("training-ground", "ground"))[0]?.id).toBe("training-entry");
    const created = await maps.createState("training-ground");
    const added = maps.addMarker(created, {
      id: "alias-marker",
      kind: "room",
      x: 0,
      y: 0,
      floorId: "ground",
    });
    expect(maps.setSelectedMarker(added, "alias-marker").selectedMarkerId).toBe("alias-marker");
    expect(
      maps
        .updateMarker(added, "alias-marker", { x: 1, y: 1 })
        .markers.find((marker) => marker.id === "alias-marker"),
    ).toMatchObject({ id: "alias-marker", x: 1, y: 1 });
    await expect(maps.changeFloor(created, "upper")).resolves.toMatchObject({ floorId: "upper" });
  });
});
