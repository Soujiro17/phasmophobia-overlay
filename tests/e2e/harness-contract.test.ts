import { describe, expect, it } from "vitest";
import {
  HARNESS_SCALES,
  HARNESS_VIEWPORTS,
  TEST_HARNESS_VERSION,
  createHarnessManifest,
  defaultHarnessState,
  isTestHarnessEnabled,
} from "../../apps/desktop/src/test-harness/contract.ts";
import { installRendererHarness } from "../../apps/desktop/src/test-harness/renderer.ts";
import { HarnessArtifactCollector } from "../../apps/desktop/src/test-harness/artifacts.ts";

describe("S12 guarded renderer harness contract", () => {
  it("requires DEV plus the exact opt-in flag", () => {
    expect(isTestHarnessEnabled({ DEV: false, search: "?test-harness=1" })).toBe(false);
    expect(isTestHarnessEnabled({ DEV: true, search: "?test-harness=0" })).toBe(false);
    expect(isTestHarnessEnabled({ DEV: true, search: "?test-harness=1" })).toBe(true);
    expect(defaultHarnessState()).toMatchObject({ enabled: true, scenario: "fresh-install" });
  });

  it("covers required resolutions/scales and scenario transitions without UI mutation", () => {
    const harness = installRendererHarness();
    expect(harness.version).toBe(TEST_HARNESS_VERSION);
    for (const viewport of HARNESS_VIEWPORTS) {
      expect(harness.setViewport(viewport.name).viewport).toEqual(viewport);
    }
    for (const scale of HARNESS_SCALES) expect(harness.setScale(scale).scale).toBe(scale);
    expect(harness.setScenario("phasmophobia-focused").scenario).toBe("phasmophobia-focused");
    expect(harness.setScenario("sleep-resume").scenario).toBe("sleep-resume");
    expect(harness.reset()).toEqual(defaultHarnessState());
  });

  it("creates an auditable artifact manifest with explicit statuses", () => {
    expect(
      createHarnessManifest("test-commit", [
        { kind: "trace", name: "renderer", path: "artifacts/renderer.json", status: "captured" },
        { kind: "native-log", name: "windows", path: "artifacts/native.log", status: "not-run" },
      ]),
    ).toEqual({
      schemaVersion: 1,
      harnessVersion: TEST_HARNESS_VERSION,
      commit: "test-commit",
      artifacts: [
        { kind: "trace", name: "renderer", path: "artifacts/renderer.json", status: "captured" },
        { kind: "native-log", name: "windows", path: "artifacts/native.log", status: "not-run" },
      ],
    });
  });

  it("collects bytes and keeps unavailable external evidence explicit", async () => {
    const writes: string[] = [];
    const collector = new HarnessArtifactCollector({
      write: async (artifact, content) => {
        writes.push(`${artifact.name}:${String(content)}`);
      },
    });
    await collector.capture(
      { kind: "console", name: "renderer-console", path: "artifacts/console.log" },
      "offline",
    );
    collector.recordNotRun({ kind: "screenshot", name: "native", path: "artifacts/native.png" });
    collector.recordFailure({ kind: "network", name: "network", path: "artifacts/network.json" });
    expect(writes).toEqual(["renderer-console:offline"]);
    expect(collector.manifest("commit").artifacts.map(({ status }) => status)).toEqual([
      "captured",
      "not-run",
      "failed",
    ]);
  });
});
