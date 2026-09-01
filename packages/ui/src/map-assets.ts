/** Vite's static import graph keeps every map image bundled and offline. */
const bundledMapAssets = import.meta.glob("../../../assets/maps/*.png", {
  eager: true,
  import: "default",
  query: "?url",
}) as Readonly<Record<string, string>>;

export function resolveMapAsset(localPath: string): string | undefined {
  const normalized = localPath.replaceAll("\\", "/");
  const key = normalized.startsWith("../../") ? `../${normalized}` : normalized;
  return bundledMapAssets[key];
}
