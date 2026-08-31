import ghostsPayload from "../../content/source/ghosts.json";
import maps from "../../content/source/maps.json";
import mechanics from "../../content/source/mechanics.json";
import assetManifest from "../../assets-manifest.json";
import { GhostsJsonDataProvider } from "@phasmo/data";
import type { GameMechanics, Map } from "@phasmo/domain";

export const createGhostsJsonProvider = () =>
  new GhostsJsonDataProvider(ghostsPayload, {
    maps: maps as Map[],
    mechanics: mechanics as GameMechanics,
  });

export { assetManifest, maps, mechanics };
