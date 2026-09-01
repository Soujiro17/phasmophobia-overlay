import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  OFFLINE_CSP,
  SecurityPolicyError,
  createOfflineFetch,
  isAllowedExternalUrl,
  isLocalResourceUrl,
  isSafeRelativePath,
  parsePersistedState,
  sanitizeExternalHtml,
  toSafeExternalLink,
} from "../../apps/desktop/src/security/index.ts";

describe("S11 offline and security boundaries", () => {
  it("[TR-550][TR-551][TR-552][TR-553][TR-554][TR-555][TR-556][TR-557][TR-558][TR-564][TR-565][TR-566][TR-567] allows only local resources", async () => {
    expect(isLocalResourceUrl("/assets/maps/training-ground.svg")).toBe(true);
    expect(isLocalResourceUrl("asset://localhost/assets/map.svg")).toBe(true);
    for (const url of [
      "https://example.com/map.svg",
      "http://127.0.0.1:1420/app",
      "//cdn.example.com/font.woff2",
      "javascript:alert(1)",
      "asset://localhost/assets/%2e%2e/secret",
    ]) {
      expect(isLocalResourceUrl(url)).toBe(false);
    }

    const fetchImplementation = vi.fn(async () => new Response("ok"));
    const offlineFetch = createOfflineFetch(fetchImplementation);
    await expect(offlineFetch("https://example.com")).rejects.toBeInstanceOf(SecurityPolicyError);
    expect(fetchImplementation).not.toHaveBeenCalled();
    await expect(offlineFetch("/content.json")).resolves.toBeInstanceOf(Response);
  });

  it("[TR-568][TR-571][TR-569][TR-570][TR-572][TR-573][TR-577][TR-578] keeps Tauri and source boundaries constrained", () => {
    const config = JSON.parse(
      readFileSync(resolve(process.cwd(), "apps/desktop/src-tauri/tauri.conf.json"), "utf8"),
    ) as {
      app: { security: { csp: string } };
    };
    const capabilities = JSON.parse(
      readFileSync(
        resolve(process.cwd(), "apps/desktop/src-tauri/capabilities/default.json"),
        "utf8",
      ),
    ) as {
      permissions: string[];
    };
    expect(config.app.security.csp).toBe(OFFLINE_CSP);
    expect(capabilities.permissions).toEqual([
      "core:window:allow-show",
      "core:window:allow-hide",
      "core:window:allow-set-always-on-top",
      "core:window:allow-set-ignore-cursor-events",
      "core:window:allow-set-position",
      "core:window:allow-center",
      "core:event:allow-listen",
      "core:event:allow-unlisten",
    ]);
    expect(capabilities.permissions).not.toContain("core:default");
    expect(capabilities.permissions).toContain("core:event:allow-listen");
    expect(capabilities.permissions).toContain("core:event:allow-unlisten");
    expect(capabilities.permissions.filter((permission) => permission.startsWith("core:event:"))).toEqual([
      "core:event:allow-listen",
      "core:event:allow-unlisten",
    ]);
    expect(
      capabilities.permissions.every(
        (permission) =>
          permission.startsWith("core:window:allow-") ||
          permission === "core:event:allow-listen" ||
          permission === "core:event:allow-unlisten",
      ),
    ).toBe(true);
    expect(config.app.security.csp).toContain("object-src 'none'");
    expect(config.app.security.csp).toContain("connect-src 'self'");
  });

  it("grants the shared panel capability to exactly the hidden controller and seven panels", () => {
    const capabilities = JSON.parse(
      readFileSync(
        resolve(process.cwd(), "apps/desktop/src-tauri/capabilities/default.json"),
        "utf8",
      ),
    ) as { windows: string[] };
    expect(capabilities.windows).toEqual([
      "main",
      "panel-evidence",
      "panel-timer-hunt",
      "panel-timer-incense",
      "panel-timer-cooldown",
      "panel-bpm",
      "panel-controls",
      "panel-maps",
    ]);
  });

  it("[TR-574][TR-576][TR-585][TR-586] requires explicit HTTPS hosts for external links", () => {
    expect(isAllowedExternalUrl("https://docs.example.test/guide", ["docs.example.test"])).toBe(
      true,
    );
    expect(isAllowedExternalUrl("https://evil.test/guide", ["docs.example.test"])).toBe(false);
    expect(isAllowedExternalUrl("javascript:alert(1)", ["docs.example.test"])).toBe(false);
    expect(
      isAllowedExternalUrl("https://docs.example.test@evil.test/", ["docs.example.test"]),
    ).toBe(false);
    expect(toSafeExternalLink("https://docs.example.test/guide", ["docs.example.test"])).toEqual({
      href: "https://docs.example.test/guide",
      target: "_blank",
      rel: "noopener noreferrer",
    });
  });

  it("[TR-575][TR-584] renders external HTML as escaped text", () => {
    const sanitized = sanitizeExternalHtml(`<img src=x onerror=alert(1)><script>alert(1)</script>`);
    expect(sanitized).not.toContain("<script");
    expect(sanitized).toContain("&lt;script&gt;");
    expect(sanitized).toContain("&lt;img");
  });

  it("[TR-587][TR-588] rejects traversal and malformed persisted state", () => {
    expect(isSafeRelativePath("assets/maps/training-ground.svg")).toBe(true);
    for (const path of [
      "../secret",
      "assets/../../secret",
      "assets/%2e%2e/secret",
      "C:\\secret",
      "/etc/passwd",
    ]) {
      expect(isSafeRelativePath(path)).toBe(false);
    }
    const validate = (value: unknown): { version: 1 } | undefined =>
      typeof value === "object" && value !== null && (value as { version?: unknown }).version === 1
        ? { version: 1 }
        : undefined;
    expect(parsePersistedState('{"version":1}', validate)).toEqual({ version: 1 });
    expect(() => parsePersistedState("{not-json", validate)).toThrow(SecurityPolicyError);
    expect(() => parsePersistedState('{"__proto__":{"version":1}}', validate)).toThrow(
      SecurityPolicyError,
    );
  });
});
