import {
  assetManifestSchema,
  type AssetEntry,
  validateAssetManifest,
} from "@phasmo/data";
import {
  localeSchema,
  mapFloorSchema,
  mapMarkerSchema,
  mapSchema,
  type Locale,
  type Map as DomainMap,
  type MapFloor,
  type MapMarker,
} from "@phasmo/domain";
import { z } from "zod";

export const MAPS_PACKAGE = "@phasmo/maps" as const;

/** A deliberately narrow provider boundary keeps UI code from seeing raw payloads. */
export interface MapDataProvider {
  getMaps(locale?: Locale): Promise<DomainMap[]>;
  getMapById?(mapId: string, locale?: Locale): Promise<DomainMap | undefined>;
}

export type MapServiceErrorCode =
  | "data-unavailable"
  | "data-invalid"
  | "manifest-invalid"
  | "map-not-found"
  | "map-invalid"
  | "floor-not-found"
  | "marker-not-found"
  | "marker-exists"
  | "asset-missing"
  | "asset-invalid"
  | "invalid-map-id"
  | "invalid-floor-id"
  | "invalid-marker-id"
  | "invalid-coordinate"
  | "invalid-viewport"
  | "state-invalid";

export class MapServiceError extends Error {
  readonly name = "MapServiceError";

  constructor(
    readonly code: MapServiceErrorCode,
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
  }
}

const id = z.string().trim().min(1);
const coordinateSchema = z
  .object({ x: z.number().finite().min(0).max(1), y: z.number().finite().min(0).max(1) })
  .strict();
const panSchema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
export const normalizedCoordinateSchema = coordinateSchema;
export const mapPanSchema = panSchema;
export const mapViewportSchema = z
  .object({ width: z.number().finite().positive(), height: z.number().finite().positive() })
  .strict();

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 4;
export const DEFAULT_ZOOM = 1;

export const mapViewStateSchema = z
  .object({
    mapId: id,
    floorId: id,
    selectedMarkerId: id.nullable(),
    markers: z.array(mapMarkerSchema),
    zoom: z.number().finite().min(MIN_ZOOM).max(MAX_ZOOM),
    pan: panSchema,
  })
  .strict();

export type NormalizedCoordinate = z.infer<typeof coordinateSchema>;
export type MapPan = z.infer<typeof panSchema>;
export type MapViewport = {
  readonly width: number;
  readonly height: number;
};
export type MapViewState = z.infer<typeof mapViewStateSchema>;
export type PixelCoordinate = {
  readonly x: number;
  readonly y: number;
};

export interface MapServiceOptions {
  readonly locale?: Locale;
  /** The S1 manifest is accepted as unknown so malformed fixture data is reported at the boundary. */
  readonly assetManifest?: unknown;
}

const clone = <T>(value: T): T => structuredClone(value);
const byId = <T extends { id: string }>(left: T, right: T): number =>
  left.id.localeCompare(right.id);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function invalidId(
  code: "invalid-map-id" | "invalid-floor-id" | "invalid-marker-id",
  value: string,
): never {
  throw new MapServiceError(code, `${code.replace("invalid-", "")} ID must not be empty: ${value}`);
}

function requireId(
  value: string,
  code: "invalid-map-id" | "invalid-floor-id" | "invalid-marker-id",
): string {
  if (typeof value !== "string" || value.trim().length === 0) invalidId(code, value);
  return value;
}

function duplicateIds(values: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) return value;
    seen.add(value);
  }
  return undefined;
}

function parseMap(value: unknown): DomainMap {
  const parsed = mapSchema.safeParse(value);
  if (!parsed.success) {
    throw new MapServiceError(
      "map-invalid",
      "The local map metadata failed runtime validation",
      parsed.error,
    );
  }
  const duplicateFloor = duplicateIds(parsed.data.floors.map((floor) => floor.id));
  const duplicateMarker = duplicateIds(parsed.data.markers.map((marker) => marker.id));
  if (duplicateFloor !== undefined || duplicateMarker !== undefined) {
    throw new MapServiceError(
      "map-invalid",
      `The local map metadata contains a duplicate ${duplicateFloor ? "floor" : "marker"} ID`,
    );
  }
  const floorIds = new Set(parsed.data.floors.map((floor) => floor.id));
  const badMarker = parsed.data.markers.find((marker) => !floorIds.has(marker.floorId));
  if (badMarker !== undefined) {
    throw new MapServiceError(
      "map-invalid",
      `Map marker ${badMarker.id} references missing floor ${badMarker.floorId}`,
    );
  }
  return clone({
    ...parsed.data,
    floors: [...parsed.data.floors].sort(byId),
    markers: [...parsed.data.markers].sort(byId),
  });
}

function parseFloor(value: unknown): MapFloor {
  const parsed = mapFloorSchema.safeParse(value);
  if (!parsed.success) {
    throw new MapServiceError(
      "map-invalid",
      "The local map floor failed runtime validation",
      parsed.error,
    );
  }
  return clone(parsed.data);
}

function parseCoordinate(value: unknown): NormalizedCoordinate {
  const parsed = coordinateSchema.safeParse(value);
  if (!parsed.success) {
    throw new MapServiceError(
      "invalid-coordinate",
      "Marker coordinates must be finite normalized values between 0 and 1",
      parsed.error,
    );
  }
  return parsed.data;
}

function parseState(value: unknown): MapViewState {
  const parsed = mapViewStateSchema.safeParse(value);
  if (!parsed.success) {
    throw new MapServiceError(
      "state-invalid",
      "The map view state failed runtime validation",
      parsed.error,
    );
  }
  const duplicateMarker = duplicateIds(parsed.data.markers.map((marker) => marker.id));
  if (duplicateMarker !== undefined) {
    throw new MapServiceError(
      "state-invalid",
      `The map view state repeats marker ID ${duplicateMarker}`,
    );
  }
  if (
    parsed.data.selectedMarkerId !== null &&
    !parsed.data.markers.some(
      (marker) =>
        marker.id === parsed.data.selectedMarkerId && marker.floorId === parsed.data.floorId,
    )
  ) {
    throw new MapServiceError(
      "state-invalid",
      "The selected marker is not visible on the selected floor",
    );
  }
  return clone(parsed.data);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function panLimit(zoom: number): number {
  return Math.max(0, zoom - 1);
}

function normalizePan(pan: MapPan, zoom: number): MapPan {
  const limit = panLimit(zoom);
  return { x: clamp(pan.x, -limit, limit), y: clamp(pan.y, -limit, limit) };
}

export function markerToPixels(marker: MapMarker, floor: MapFloor): PixelCoordinate {
  const parsedMarker = mapMarkerSchema.safeParse(marker);
  if (!parsedMarker.success) {
    throw new MapServiceError(
      "invalid-coordinate",
      "The marker failed coordinate validation",
      parsedMarker.error,
    );
  }
  const parsedFloor = mapFloorSchema.safeParse(floor);
  if (!parsedFloor.success) {
    throw new MapServiceError(
      "map-invalid",
      "The map floor failed runtime validation",
      parsedFloor.error,
    );
  }
  return {
    x: parsedMarker.data.x * parsedFloor.data.width,
    y: parsedMarker.data.y * parsedFloor.data.height,
  };
}

export const projectMarkerToFloorPixels = markerToPixels;

export function pixelsToNormalizedCoordinate(
  point: PixelCoordinate,
  floor: MapFloor,
): NormalizedCoordinate {
  const parsedFloor = mapFloorSchema.safeParse(floor);
  if (!parsedFloor.success) {
    throw new MapServiceError(
      "map-invalid",
      "The map floor failed runtime validation",
      parsedFloor.error,
    );
  }
  if (
    !isRecord(point) ||
    typeof point.x !== "number" ||
    typeof point.y !== "number" ||
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y)
  ) {
    throw new MapServiceError("invalid-coordinate", "Pixel coordinates must be finite numbers");
  }
  return parseCoordinate({
    x: point.x / parsedFloor.data.width,
    y: point.y / parsedFloor.data.height,
  });
}

export const floorPixelsToNormalized = pixelsToNormalizedCoordinate;

export function serializeMapState(state: MapViewState): string {
  const parsed = parseState(state);
  return JSON.stringify({
    ...parsed,
    markers: [...parsed.markers].sort(byId),
  });
}

export function deserializeMapState(serialized: string): MapViewState {
  if (typeof serialized !== "string") {
    throw new MapServiceError("state-invalid", "Serialized map state must be a string");
  }
  try {
    return parseState(JSON.parse(serialized) as unknown);
  } catch (error) {
    if (error instanceof MapServiceError) throw error;
    throw new MapServiceError("state-invalid", "Serialized map state is not valid JSON", error);
  }
}

export class OfflineMapService {
  private readonly locale: Locale;
  private readonly assetEntries: ReadonlyMap<string, AssetEntry> | undefined;

  constructor(
    private readonly provider: MapDataProvider,
    options: MapServiceOptions = {},
  ) {
    const selectedLocale = localeSchema.safeParse(options.locale ?? "en");
    this.locale = selectedLocale.success ? selectedLocale.data : "en";
    if (options.assetManifest !== undefined) {
      try {
        const manifest = validateAssetManifest(options.assetManifest);
        // Also retain the schema parse here to make this dependency explicit to bundlers and type consumers.
        assetManifestSchema.parse(manifest);
        this.assetEntries = new Map(manifest.assets.map((asset) => [asset.id, asset]));
      } catch (error) {
        throw new MapServiceError(
          "manifest-invalid",
          "The local asset manifest failed runtime validation",
          error,
        );
      }
    }
  }

  async listMaps(locale: Locale = this.locale): Promise<DomainMap[]> {
    let maps: readonly DomainMap[];
    try {
      maps = await this.provider.getMaps(locale);
    } catch (error) {
      throw new MapServiceError(
        "data-unavailable",
        "The local map data could not be loaded",
        error,
      );
    }
    if (!Array.isArray(maps)) {
      throw new MapServiceError(
        "data-invalid",
        "The local map provider returned a non-array result",
      );
    }
    return maps
      .map((map) => this.validateMapAndAssets(parseMap(map)))
      .sort(byId)
      .map(clone);
  }

  /** Provider-shaped aliases make the map boundary easy to consume from other domain slices. */
  async getMaps(locale: Locale = this.locale): Promise<DomainMap[]> {
    return this.listMaps(locale);
  }

  async getMap(mapId: string, locale: Locale = this.locale): Promise<DomainMap> {
    requireId(mapId, "invalid-map-id");
    let map: DomainMap | undefined;
    try {
      map = this.provider.getMapById
        ? await this.provider.getMapById(mapId, locale)
        : (await this.provider.getMaps(locale)).find((candidate) => candidate.id === mapId);
    } catch (error) {
      throw new MapServiceError(
        "data-unavailable",
        "The local map data could not be loaded",
        error,
      );
    }
    if (map === undefined)
      throw new MapServiceError("map-not-found", `Map ${mapId} was not found locally`);
    return clone(this.validateMapAndAssets(parseMap(map)));
  }

  async getMapById(mapId: string, locale: Locale = this.locale): Promise<DomainMap> {
    return this.getMap(mapId, locale);
  }

  async getFloor(mapId: string, floorId: string, locale: Locale = this.locale): Promise<MapFloor> {
    requireId(mapId, "invalid-map-id");
    requireId(floorId, "invalid-floor-id");
    const map = await this.getMap(mapId, locale);
    return clone(this.requireFloor(map, floorId));
  }

  async getMapFloor(
    mapId: string,
    floorId: string,
    locale: Locale = this.locale,
  ): Promise<MapFloor> {
    return this.getFloor(mapId, floorId, locale);
  }

  async getMarkers(
    mapId: string,
    floorId?: string,
    locale: Locale = this.locale,
  ): Promise<MapMarker[]> {
    requireId(mapId, "invalid-map-id");
    if (floorId !== undefined) requireId(floorId, "invalid-floor-id");
    const map = await this.getMap(mapId, locale);
    if (floorId === undefined) return clone(map.markers);
    this.requireFloor(map, floorId);
    return clone(map.markers.filter((marker) => marker.floorId === floorId));
  }

  async getMapMarkers(
    mapId: string,
    floorId?: string,
    locale: Locale = this.locale,
  ): Promise<MapMarker[]> {
    return this.getMarkers(mapId, floorId, locale);
  }

  async getFloorAsset(
    mapId: string,
    floorId: string,
    locale: Locale = this.locale,
  ): Promise<AssetEntry> {
    const floor = await this.getFloor(mapId, floorId, locale);
    return clone(this.requireAsset(floor.imageAssetId));
  }

  async openMap(
    mapId: string,
    floorId?: string,
    locale: Locale = this.locale,
  ): Promise<MapViewState> {
    const map = await this.getMap(mapId, locale);
    const selectedFloorId = floorId ?? map.floors[0]?.id;
    if (selectedFloorId === undefined) {
      throw new MapServiceError("map-invalid", `Map ${mapId} has no floors`);
    }
    this.requireFloor(map, selectedFloorId);
    return {
      mapId: map.id,
      floorId: selectedFloorId,
      selectedMarkerId: null,
      markers: clone(map.markers),
      zoom: DEFAULT_ZOOM,
      pan: { x: 0, y: 0 },
    };
  }

  async createState(
    mapId: string,
    floorId?: string,
    locale: Locale = this.locale,
  ): Promise<MapViewState> {
    return this.openMap(mapId, floorId, locale);
  }

  async switchMap(state: MapViewState, mapId: string, floorId?: string): Promise<MapViewState> {
    const current = parseState(state);
    requireId(mapId, "invalid-map-id");
    return this.openMap(mapId, floorId, this.locale).then((next) => ({
      ...next,
      zoom: current.zoom,
      pan: normalizePan(current.pan, current.zoom),
    }));
  }

  async switchFloor(state: MapViewState, floorId: string): Promise<MapViewState> {
    const current = parseState(state);
    requireId(floorId, "invalid-floor-id");
    const map = await this.getMap(current.mapId);
    this.requireFloor(map, floorId);
    const selected =
      current.selectedMarkerId !== null &&
      current.markers.some(
        (marker) => marker.id === current.selectedMarkerId && marker.floorId === floorId,
      )
        ? current.selectedMarkerId
        : null;
    return { ...current, floorId, selectedMarkerId: selected };
  }

  async changeFloor(state: MapViewState, floorId: string): Promise<MapViewState> {
    return this.switchFloor(state, floorId);
  }

  selectMarker(state: MapViewState, markerId: string | null): MapViewState {
    const current = parseState(state);
    if (markerId === null) return { ...current, selectedMarkerId: null };
    requireId(markerId, "invalid-marker-id");
    if (
      !current.markers.some(
        (marker) => marker.id === markerId && marker.floorId === current.floorId,
      )
    ) {
      throw new MapServiceError(
        "marker-not-found",
        `Marker ${markerId} is not visible on floor ${current.floorId}`,
      );
    }
    return { ...current, selectedMarkerId: markerId };
  }

  setSelectedMarker(state: MapViewState, markerId: string | null): MapViewState {
    return this.selectMarker(state, markerId);
  }

  placeMarker(state: MapViewState, marker: MapMarker): MapViewState {
    const current = parseState(state);
    const parsedMarker = mapMarkerSchema.safeParse(marker);
    if (!parsedMarker.success) {
      throw new MapServiceError(
        "invalid-coordinate",
        "The marker failed runtime validation",
        parsedMarker.error,
      );
    }
    if (parsedMarker.data.floorId !== current.floorId) {
      throw new MapServiceError(
        "floor-not-found",
        "A marker can only be placed on the selected floor",
      );
    }
    if (current.markers.some((existing) => existing.id === parsedMarker.data.id)) {
      throw new MapServiceError("marker-exists", `Marker ${parsedMarker.data.id} already exists`);
    }
    return { ...current, markers: [...current.markers, clone(parsedMarker.data)].sort(byId) };
  }

  addMarker(state: MapViewState, marker: MapMarker): MapViewState {
    return this.placeMarker(state, marker);
  }

  moveMarker(
    state: MapViewState,
    markerId: string,
    coordinate: NormalizedCoordinate,
  ): MapViewState {
    const current = parseState(state);
    requireId(markerId, "invalid-marker-id");
    const nextCoordinate = parseCoordinate(coordinate);
    const markerIndex = current.markers.findIndex(
      (marker) => marker.id === markerId && marker.floorId === current.floorId,
    );
    if (markerIndex < 0)
      throw new MapServiceError("marker-not-found", `Marker ${markerId} was not found`);
    const markers = current.markers.map((marker, index) =>
      index === markerIndex ? { ...marker, ...nextCoordinate } : marker,
    );
    return { ...current, markers };
  }

  updateMarker(
    state: MapViewState,
    markerId: string,
    coordinate: NormalizedCoordinate,
  ): MapViewState {
    return this.moveMarker(state, markerId, coordinate);
  }

  removeMarker(state: MapViewState, markerId: string): MapViewState {
    const current = parseState(state);
    requireId(markerId, "invalid-marker-id");
    if (
      !current.markers.some(
        (marker) => marker.id === markerId && marker.floorId === current.floorId,
      )
    ) {
      throw new MapServiceError("marker-not-found", `Marker ${markerId} was not found`);
    }
    return {
      ...current,
      markers: current.markers.filter((marker) => marker.id !== markerId),
      selectedMarkerId: current.selectedMarkerId === markerId ? null : current.selectedMarkerId,
    };
  }

  setZoom(state: MapViewState, zoom: number): MapViewState {
    const current = parseState(state);
    if (!Number.isFinite(zoom))
      throw new MapServiceError("invalid-viewport", "Zoom must be finite");
    const nextZoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    return { ...current, zoom: nextZoom, pan: normalizePan(current.pan, nextZoom) };
  }

  zoomBy(state: MapViewState, delta: number): MapViewState {
    if (!Number.isFinite(delta))
      throw new MapServiceError("invalid-viewport", "Zoom delta must be finite");
    return this.setZoom(state, state.zoom + delta);
  }

  setPan(state: MapViewState, pan: MapPan): MapViewState {
    const current = parseState(state);
    if (!panSchema.safeParse(pan).success)
      throw new MapServiceError("invalid-viewport", "Pan must be finite");
    return { ...current, pan: normalizePan(pan, current.zoom) };
  }

  panBy(state: MapViewState, delta: MapPan): MapViewState {
    const current = parseState(state);
    if (!panSchema.safeParse(delta).success)
      throw new MapServiceError("invalid-viewport", "Pan delta must be finite");
    return this.setPan(current, { x: current.pan.x + delta.x, y: current.pan.y + delta.y });
  }

  resetZoom(state: MapViewState): MapViewState {
    const current = parseState(state);
    return { ...current, zoom: DEFAULT_ZOOM, pan: { x: 0, y: 0 } };
  }

  async fitToScreen(state: MapViewState, viewport: MapViewport): Promise<MapViewState> {
    const current = parseState(state);
    if (
      !isRecord(viewport) ||
      typeof viewport.width !== "number" ||
      typeof viewport.height !== "number" ||
      !Number.isFinite(viewport.width) ||
      !Number.isFinite(viewport.height) ||
      viewport.width <= 0 ||
      viewport.height <= 0
    ) {
      throw new MapServiceError(
        "invalid-viewport",
        "Viewport dimensions must be finite and positive",
      );
    }
    const floor = await this.getFloor(current.mapId, current.floorId);
    const zoom = clamp(
      Math.min(viewport.width / floor.width, viewport.height / floor.height),
      MIN_ZOOM,
      MAX_ZOOM,
    );
    return { ...current, zoom, pan: { x: 0, y: 0 } };
  }

  markersOnFloor(state: MapViewState, floorId: string = state.floorId): MapMarker[] {
    const current = parseState(state);
    requireId(floorId, "invalid-floor-id");
    return clone(current.markers.filter((marker) => marker.floorId === floorId));
  }

  private validateMapAndAssets(map: DomainMap): DomainMap {
    for (const floor of map.floors) this.requireAsset(floor.imageAssetId);
    return map;
  }

  private requireFloor(map: DomainMap, floorId: string): MapFloor {
    const floor = map.floors.find((candidate) => candidate.id === floorId);
    if (floor === undefined)
      throw new MapServiceError(
        "floor-not-found",
        `Floor ${floorId} was not found on map ${map.id}`,
      );
    return parseFloor(floor);
  }

  private requireAsset(assetId: string): AssetEntry {
    if (this.assetEntries === undefined) {
      throw new MapServiceError(
        "asset-missing",
        `No local asset manifest is available for ${assetId}`,
      );
    }
    const asset = this.assetEntries.get(assetId);
    if (asset === undefined)
      throw new MapServiceError("asset-missing", `Map asset ${assetId} is missing locally`);
    if (asset.type !== "map" || !asset.mime.startsWith("image/")) {
      throw new MapServiceError("asset-invalid", `Asset ${assetId} is not a valid local map asset`);
    }
    return asset;
  }
}

export { OfflineMapService as MapService };
