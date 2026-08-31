/** Vite's static import graph keeps every ghost asset bundled and offline. */
const bundledGhostAssets = import.meta.glob("../../../assets/ghosts/**/*", {
  eager: true,
  import: "default",
  query: "?url",
}) as Readonly<Record<string, string>>;

export function resolveGhostAsset(localPath: string): string | undefined {
  const normalized = localPath.replaceAll("\\", "/");
  const key = normalized.startsWith("../../") ? `../${normalized}` : normalized;
  return bundledGhostAssets[key];
}
