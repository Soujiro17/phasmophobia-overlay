import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { BPM_PACKAGE } from "@phasmo/bpm";
import { CANDIDATE_ENGINE_PACKAGE } from "@phasmo/candidate-engine";
import { DATA_PACKAGE } from "@phasmo/data";
import { DOMAIN_PACKAGE } from "@phasmo/domain";
import { I18N_PACKAGE } from "@phasmo/i18n";
import { MAPS_PACKAGE } from "@phasmo/maps";
import { SETTINGS_PACKAGE } from "@phasmo/settings";
import { TIMERS_PACKAGE } from "@phasmo/timers";
import { UI_PACKAGE } from "@phasmo/ui";

describe("workspace foundation", () => {
  it("resolves every package through its public entry point", () => {
    expect([
      DOMAIN_PACKAGE,
      DATA_PACKAGE,
      CANDIDATE_ENGINE_PACKAGE,
      TIMERS_PACKAGE,
      BPM_PACKAGE,
      MAPS_PACKAGE,
      I18N_PACKAGE,
      SETTINGS_PACKAGE,
      UI_PACKAGE,
    ]).toHaveLength(9);
  });

  it("rejects critical package dependency cycles", () => {
    const output = execFileSync(process.execPath, ["scripts/check-critical-cycles.mjs"], {
      encoding: "utf8",
    });

    expect(output).toContain("Critical package cycle check passed");
  });
});
