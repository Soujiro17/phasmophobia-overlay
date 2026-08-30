/** S12 test-only contracts. This module is loaded only by the DEV harness entrypoint. */

export const TEST_HARNESS_VERSION = "s12.1" as const;

export type HarnessScenario =
  | "fresh-install"
  | "phasmophobia-running"
  | "phasmophobia-focused"
  | "hunt-started"
  | "hunt-stopped"
  | "smudge-triggered"
  | "keyboard-shortcut"
  | "timer-tick"
  | "sleep-resume";

export type HarnessViewport = Readonly<{
  name: "1080p" | "1440p" | "4k";
  width: 1920 | 2560 | 3840;
  height: 1080 | 1440 | 2160;
}>;

export const HARNESS_VIEWPORTS: readonly HarnessViewport[] = [
  { name: "1080p", width: 1920, height: 1080 },
  { name: "1440p", width: 2560, height: 1440 },
  { name: "4k", width: 3840, height: 2160 },
];

export const HARNESS_SCALES = [1, 1.25, 1.5] as const;

export type HarnessState = Readonly<{
  enabled: true;
  scenario: HarnessScenario;
  viewport: HarnessViewport;
  scale: (typeof HARNESS_SCALES)[number];
}>;

export type HarnessArtifact = Readonly<{
  kind: "screenshot" | "trace" | "console" | "network" | "native-log";
  name: string;
  path: string;
  status: "captured" | "not-run" | "failed";
}>;

export type HarnessArtifactManifest = Readonly<{
  schemaVersion: 1;
  harnessVersion: typeof TEST_HARNESS_VERSION;
  commit: string;
  artifacts: readonly HarnessArtifact[];
}>;

export function isTestHarnessEnabled(environment: { DEV?: boolean; search?: string }): boolean {
  return environment.DEV === true && environment.search?.includes("test-harness=1") === true;
}

export function defaultHarnessState(): HarnessState {
  return {
    enabled: true,
    scenario: "fresh-install",
    viewport: HARNESS_VIEWPORTS[0]!,
    scale: 1,
  };
}

export function createHarnessManifest(
  commit: string,
  artifacts: readonly HarnessArtifact[],
): HarnessArtifactManifest {
  return {
    schemaVersion: 1,
    harnessVersion: TEST_HARNESS_VERSION,
    commit,
    artifacts: artifacts.map((artifact) => ({ ...artifact })),
  };
}
