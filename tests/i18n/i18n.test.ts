import { describe, expect, it } from "vitest";
import {
  assertCatalogParity,
  createTranslator,
  formatDecimal,
  getEvidenceDisplayModel,
  getEvidenceStateLabel,
  getGhostDisplayModel,
  getOverlayDisplayCopy,
  getLocaleDirection,
  messages,
} from "@phasmo/i18n";

describe("S10 local translations", () => {
  it("keeps locale keys in lockstep and falls back to English", () => {
    expect(assertCatalogParity()).toBe(true);
    expect(Object.keys(messages.en).sort()).toEqual(Object.keys(messages.es).sort());
    expect(createTranslator("unknown")("nav.settings")).toBe("Settings");
  });

  it("formats decimals by locale and exposes direction", () => {
    expect(formatDecimal(1.5, "en")).toBe("1.5");
    expect(formatDecimal(1.5, "es")).toBe("1,5");
    expect(getLocaleDirection("en")).toBe("ltr");
    expect(getLocaleDirection("ar")).toBe("rtl");
  });

  it("provides localized display models with safe icon fallbacks", () => {
    const evidence = {
      id: "spirit-box",
      name: { en: "Spirit Box", es: "Spirit Box" },
      kind: "standard" as const,
    };
    const ghost = {
      id: "spirit",
      name: { en: "Spirit", es: "Espíritu" },
      icon: "ghost-spirit",
    } as never;
    expect(getEvidenceDisplayModel(evidence, "es")).toMatchObject({
      label: "Spirit Box",
      kindLabel: "Estándar",
      iconAssetId: "evidence-default",
      iconFallback: true,
    });
    expect(getGhostDisplayModel(ghost, "es")).toMatchObject({
      label: "Espíritu",
      iconAssetId: "ghost-spirit",
      iconFallback: false,
    });
    expect(getEvidenceStateLabel("rejected", "es")).toBe("Rechazada");
    expect(getOverlayDisplayCopy("es").timerStatuses.running).toBe("En curso");
    expect(getOverlayDisplayCopy("es").actions.move).toBe("Mover panel");
  });
});
