import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { MapsJsonDataProvider, WikiJsonDataProvider } from "@phasmo/data";
import { MemorySettingsStorage, SettingsStore } from "@phasmo/settings";
import { TimerEngine } from "@phasmo/timers";
import { BpmAudioSession, createFixtureAudioSourceAdapter } from "@phasmo/bpm";
import { OverlayApp, type OverlayServices } from "@phasmo/ui";
import maps from "../../content/source/maps.json";
import wiki from "../../content/source/wiki.json";
import { createGhostsJsonProvider } from "../support/ghosts-json.ts";

const stylesheet = readFileSync(resolve(process.cwd(), "apps/desktop/src/styles.css"), "utf8");

async function services(): Promise<OverlayServices> {
  const provider = createGhostsJsonProvider();
  const [ghosts, evidences] = await Promise.all([
    provider.getGhosts("en"),
    provider.getEvidences("en"),
  ]);
  return {
    provider,
    candidateEngine: new CandidateEngine(ghosts, evidences),
    timers: new TimerEngine(),
    bpm: new BpmAudioSession(createFixtureAudioSourceAdapter()),
    maps: new MapsJsonDataProvider(maps),
    wiki: new WikiJsonDataProvider(wiki),
    settings: new SettingsStore({ storage: new MemorySettingsStorage() }),
  };
}

describe("FPS-A12 distributed panel viewport contract", () => {
  beforeEach(() => {
    const style = document.createElement("style");
    style.dataset.viewportContract = "true";
    style.textContent = stylesheet;
    document.head.append(style);
  });

  afterEach(() => {
    document.querySelector("style[data-viewport-contract]")?.remove();
    document.documentElement.removeAttribute("style");
    document.body.removeAttribute("style");
  });

  it.each([
    ["desktop", 420, 240],
    ["tablet", 1280, 720],
    ["large", 1920, 1080],
    ["narrow-panel", 240, 160],
  ])("keeps document scrolling disabled at %s (%dx%d)", async (_name, width, height) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
    document.documentElement.style.width = `${width}px`;
    document.documentElement.style.height = `${height}px`;
    document.body.style.width = `${width}px`;
    document.body.style.height = `${height}px`;

    const root = document.createElement("div");
    root.id = "root";
    document.body.append(root);
    const view = render(
      <OverlayApp
        initialViewMode="panels"
        panelId="evidence"
        services={await services()}
      />,
      { container: root },
    );
    const panel = await screen.findByRole("region", { name: "Panel de evidencias" });
    const body = panel.querySelector<HTMLElement>(".distributed-panel__body");
    const ghostList = panel.querySelector<HTMLElement>(".ghost-list");
    expect(body).not.toBeNull();
    expect(ghostList).not.toBeNull();
    expect(getComputedStyle(document.documentElement).overflow).toBe("hidden");
    expect(getComputedStyle(document.body).overflow).toBe("hidden");
    expect(getComputedStyle(document.getElementById("root")!).overflow).toBe("hidden");
    expect(getComputedStyle(panel).overflow).toBe("hidden");
    expect(getComputedStyle(body!).overflowX).toBe("hidden");
    expect(getComputedStyle(body!).overflowY).toBe("hidden");
    expect(getComputedStyle(ghostList!).overflowY).toBe("auto");
    expect(getComputedStyle(body!).minHeight).toBe("0");
    expect(getComputedStyle(body!).minWidth).toBe("0");
    view.unmount();
    root.remove();
  });
});
