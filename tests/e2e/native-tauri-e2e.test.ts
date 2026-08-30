import { describe, expect, it, vi } from "vitest";
import {
  createNativeHarnessAdapter,
  nativeHarnessCommands,
} from "../../apps/desktop/src/test-harness/native.ts";
import type { Invoke } from "../../apps/desktop/src/native/window.ts";

describe("S12 native Tauri E2E adapter contract", () => {
  it("routes state/scenario calls through feature-gated IPC names", async () => {
    const invoke = vi.fn<Invoke>(async <T>(command: string, args?: Record<string, unknown>) => {
      if (command === nativeHarnessCommands.state)
        return { enabled: true, scenario: "fresh-install" } as T;
      expect(command).toBe(nativeHarnessCommands.scenario);
      expect(args).toEqual({ name: "hunt-started" });
      return { enabled: true, scenario: "hunt-started" } as T;
    });
    const adapter = createNativeHarnessAdapter(invoke as unknown as Invoke);
    await expect(adapter.state()).resolves.toEqual({ enabled: true, scenario: "fresh-install" });
    await expect(adapter.scenario("hunt-started")).resolves.toEqual({
      enabled: true,
      scenario: "hunt-started",
    });
    expect(invoke).toHaveBeenNthCalledWith(1, nativeHarnessCommands.state);
    expect(invoke).toHaveBeenNthCalledWith(2, nativeHarnessCommands.scenario, {
      name: "hunt-started",
    });
  });
});
