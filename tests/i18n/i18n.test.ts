import { describe, expect, it } from "vitest";
import {
  assertCatalogParity,
  createTranslator,
  formatDecimal,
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
});
