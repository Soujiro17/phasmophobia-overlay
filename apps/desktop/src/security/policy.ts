/** Runtime security policy shared by the renderer and deterministic seam tests. */
export const OFFLINE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

const LOCAL_SCHEMES = new Set(["asset:", "tauri:"]);
const DANGEROUS_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:"]);
const MAX_PERSISTED_STATE_BYTES = 256 * 1024;
const MAX_JSON_DEPTH = 32;
const MAX_JSON_NODES = 10_000;

export class SecurityPolicyError extends Error {
  readonly code = "SECURITY_POLICY_VIOLATION" as const;

  constructor(message: string) {
    super(message);
    this.name = "SecurityPolicyError";
  }
}

function normalizedScheme(value: string): string {
  return value.trim().toLowerCase().split(":", 1)[0] + ":";
}

/** True only for bundled relative resources and Tauri's local asset schemes. */
export function isLocalResourceUrl(value: string): boolean {
  if (typeof value !== "string" || !value.trim()) return false;
  const candidate = value.trim();
  const scheme = normalizedScheme(candidate);
  if (DANGEROUS_SCHEMES.has(scheme)) return false;
  if (LOCAL_SCHEMES.has(scheme)) {
    if (/%(?:2e|2f|5c)/iu.test(candidate)) return false;
    try {
      const parsed = new URL(candidate);
      return parsed.hostname === "localhost" && isSafeRelativePath(parsed.pathname.slice(1));
    } catch {
      return false;
    }
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(candidate)) return false;
  if (candidate.startsWith("//") || candidate.startsWith("\\")) return false;
  return isSafeRelativePath(candidate.startsWith("/") ? candidate.slice(1) : candidate);
}

/** Runtime fetch seam that rejects remote requests before the platform is touched. */
export function createOfflineFetch(
  fetchImplementation: typeof globalThis.fetch,
): typeof globalThis.fetch {
  return (input, init) => {
    const value = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!isLocalResourceUrl(value)) {
      return Promise.reject(new SecurityPolicyError("Remote network requests are disabled"));
    }
    return fetchImplementation(input, init);
  };
}

/** HTML is intentionally rendered as text: external markup never enters the DOM as HTML. */
export function sanitizeExternalHtml(value: string): string {
  if (typeof value !== "string") throw new SecurityPolicyError("HTML content must be a string");
  return value
    .slice(0, 100_000)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** External navigation is opt-in and restricted to an explicit HTTPS host allowlist. */
export function isAllowedExternalUrl(value: string, allowedHosts: readonly string[]): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" &&
      parsed.username === "" &&
      parsed.password === "" &&
      allowedHosts.some((host) => parsed.hostname.toLowerCase() === host.toLowerCase())
    );
  } catch {
    return false;
  }
}

export type SafeExternalLink = Readonly<{
  href: string;
  target: "_blank";
  rel: "noopener noreferrer";
}>;

export function toSafeExternalLink(
  value: string,
  allowedHosts: readonly string[],
): SafeExternalLink | null {
  if (!isAllowedExternalUrl(value, allowedHosts)) return null;
  return { href: new URL(value).href, target: "_blank", rel: "noopener noreferrer" };
}

/** Asset/content paths must remain relative and cannot escape the bundled root. */
export function isSafeRelativePath(value: string): boolean {
  if (typeof value !== "string" || !value || value.includes("\0")) return false;
  if (/^(?:[a-z]:[\\/]|[\\/]{1,2})/i.test(value)) return false;
  let decoded = value;
  for (let pass = 0; pass < 2; pass += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      return false;
    }
  }
  if (decoded.includes("\\")) return false;
  const segments = decoded.split("/");
  return segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function assertJsonSafety(value: unknown, depth: number, state: { nodes: number }): void {
  state.nodes += 1;
  if (state.nodes > MAX_JSON_NODES || depth > MAX_JSON_DEPTH) {
    throw new SecurityPolicyError("Persisted state exceeds safety limits");
  }
  if (Array.isArray(value)) {
    for (const item of value) assertJsonSafety(item, depth + 1, state);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (key === "__proto__" || key === "prototype" || key === "constructor") {
        throw new SecurityPolicyError("Persisted state contains a forbidden object key");
      }
      assertJsonSafety(item, depth + 1, state);
    }
  }
}

/** Parse and validate untrusted localStorage/file state before it reaches a domain adapter. */
export function parsePersistedState<T>(
  serialized: string,
  validate: (value: unknown) => T | undefined,
): T {
  if (
    typeof serialized !== "string" ||
    new TextEncoder().encode(serialized).byteLength > MAX_PERSISTED_STATE_BYTES
  ) {
    throw new SecurityPolicyError("Persisted state is missing or too large");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized) as unknown;
  } catch (error) {
    throw new SecurityPolicyError(`Persisted state is not valid JSON: ${String(error)}`);
  }
  assertJsonSafety(parsed, 0, { nodes: 0 });
  const validated = validate(parsed);
  if (validated === undefined) throw new SecurityPolicyError("Persisted state failed validation");
  return validated;
}
