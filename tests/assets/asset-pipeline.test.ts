import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ContentValidationError, validateAssetManifest } from "@phasmo/data";
import { syncAssets } from "../../scripts/sync-assets.ts";

const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>\n';
const hash = (value: string): string => createHash("sha256").update(value).digest("hex");

function fixtureRoot(): {
  root: string;
  manifestPath: string;
  assetPath: string;
  assetHash: string;
} {
  const root = mkdtempSync(join(tmpdir(), "phasmo-assets-"));
  mkdirSync(join(root, "assets"), { recursive: true });
  const assetPath = join(root, "assets", "fixture.svg");
  writeFileSync(assetPath, svg, "utf8");
  const assetHash = hash(svg);
  const manifestPath = join(root, "manifest.json");
  writeFileSync(
    manifestPath,
    JSON.stringify({
      schemaVersion: 1,
      sourceVersion: "test",
      extractedAt: "2026-08-29T12:00:00+00:00",
      assets: [
        {
          id: "fixture-icon",
          type: "icon",
          source: "test-authored",
          localPath: "assets/fixture.svg",
          mime: "image/svg+xml",
          sha256: assetHash,
          required: true,
          permission: {
            status: "original-authored",
            redistributable: true,
            recordPath: "permission.md",
          },
        },
      ],
    }),
    "utf8",
  );
  return { root, manifestPath, assetPath, assetHash };
}

describe("S1 local asset sync and validation", () => {
  it("validates the checked-in vendored manifest entirely offline", () => {
    const reportPath = join(mkdtempSync(join(tmpdir(), "phasmo-assets-report-")), "report.json");
    const report = syncAssets({ root: resolve(process.cwd()), report: reportPath });
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), "assets-manifest.json"), "utf8"),
    ) as {
      assets: Array<{ localPath: string }>;
    };

    expect(report.status).toBe("PASS");
    expect(report.networkRequests).toBe(0);
    expect(report.assets).toHaveLength(40);
    expect(report.assets.every((asset) => asset.status === "PASS")).toBe(true);
    expect(manifest.assets.every((asset) => !/^https?:/u.test(asset.localPath))).toBe(true);
  });

  it("validates local MIME/checksum without making network requests", () => {
    const fixture = fixtureRoot();
    const report = syncAssets({
      root: fixture.root,
      manifest: fixture.manifestPath,
      report: "report.json",
    });
    expect(report.status).toBe("PASS");
    expect(report.networkRequests).toBe(0);
    expect(report.assets[0]?.observedSha256).toBe(fixture.assetHash);
    expect(JSON.parse(readFileSync(join(fixture.root, "report.json"), "utf8"))).toMatchObject({
      status: "PASS",
    });
  });

  it("fails a corrupt asset and a missing required asset", () => {
    const corrupt = fixtureRoot();
    writeFileSync(corrupt.assetPath, `${svg}corrupt`, "utf8");
    expect(() =>
      syncAssets({ root: corrupt.root, manifest: corrupt.manifestPath, report: "corrupt.json" }),
    ).toThrow("checksum mismatch");

    const missing = fixtureRoot();
    writeFileSync(
      missing.manifestPath,
      readFileSync(missing.manifestPath, "utf8").replace(
        "assets/fixture.svg",
        "assets/missing.svg",
      ),
      "utf8",
    );
    expect(() =>
      syncAssets({ root: missing.root, manifest: missing.manifestPath, report: "missing.json" }),
    ).toThrow("Required asset is missing");
  });

  it("rejects duplicate IDs and MIME spoofing", () => {
    const fixture = fixtureRoot();
    const manifest = JSON.parse(readFileSync(fixture.manifestPath, "utf8")) as {
      assets: Array<Record<string, unknown>>;
    };
    manifest.assets.push({ ...manifest.assets[0], localPath: "assets/other.svg" });
    expect(() => validateAssetManifest(manifest)).toThrow(ContentValidationError);
    writeFileSync(fixture.assetPath, "not an svg", "utf8");
    expect(() =>
      syncAssets({ root: fixture.root, manifest: fixture.manifestPath, report: "mime.json" }),
    ).toThrow("MIME mismatch");
  });

  it("rejects a malformed manifest before reading any files", () => {
    expect(() => validateAssetManifest({})).toThrow(ContentValidationError);
  });
});
