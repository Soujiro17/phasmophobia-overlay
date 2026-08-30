import type { Invoke } from "../native/window.ts";

export const nativeHarnessCommands = {
  state: "test_harness_state",
  scenario: "test_harness_scenario",
} as const;

export type NativeHarnessSnapshot = Readonly<{
  enabled: true;
  scenario: string;
}>;

export interface NativeHarnessAdapter {
  state(): Promise<NativeHarnessSnapshot>;
  scenario(name: string): Promise<NativeHarnessSnapshot>;
}

/** Adapter used by the native E2E runner; production code never constructs this seam. */
export function createNativeHarnessAdapter(invoke: Invoke): NativeHarnessAdapter {
  return {
    state: () => invoke<NativeHarnessSnapshot>(nativeHarnessCommands.state),
    scenario: (name) => invoke<NativeHarnessSnapshot>(nativeHarnessCommands.scenario, { name }),
  };
}
