import ghostsPayload from "../../content/source/ghosts.json";
import assetManifest from "../../assets-manifest.json";
import { GhostsJsonDataProvider } from "@phasmo/data";

export const createGhostsJsonProvider = () => new GhostsJsonDataProvider(ghostsPayload);

export { assetManifest };
