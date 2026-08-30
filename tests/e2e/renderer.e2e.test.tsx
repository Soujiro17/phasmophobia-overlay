import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BpmAudioSession, createFixtureAudioSourceAdapter } from "@phasmo/bpm";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { LocalDataProvider } from "@phasmo/data";
import { OfflineMapService } from "@phasmo/maps";
import { TimerEngine } from "@phasmo/timers";
import { OverlayApp, type OverlayServices } from "@phasmo/ui";
import snapshot from "../../content/snapshots/normalized-content.json";
import assetManifest from "../../assets-manifest.json";

async function createServices(
  provider = new LocalDataProvider(snapshot),
): Promise<OverlayServices> {
  const [ghosts, evidences] = await Promise.all([
    provider.getGhosts("en"),
    provider.getEvidences("en"),
  ]);
  return {
    provider,
    candidateEngine: new CandidateEngine(ghosts, evidences),
    timers: new TimerEngine(),
    bpm: new BpmAudioSession(createFixtureAudioSourceAdapter()),
    maps: new OfflineMapService(provider, { assetManifest }),
  };
}

describe("S12 renderer E2E flows", () => {
  beforeEach(() => window.localStorage.clear());

  it("covers startup, evidence states, journal, candidates and reset", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await createServices()} />);
    await screen.findByRole("heading", { name: "Candidates" });

    const evidence = screen.getByRole("button", { name: /Spirit Box: Unknown/i });
    await user.click(evidence);
    expect(screen.getByRole("button", { name: /Spirit Box: Confirmed/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: /Spirit Box: Confirmed/i }));
    expect(screen.getByRole("button", { name: /Spirit Box: Rejected/i })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Spirit Box: Rejected/i }));
    expect(screen.getByRole("button", { name: /Spirit Box: Unknown/i })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Expand Spirit" }));
    expect(screen.getByText("Abilities")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Select Spirit" }));
    expect(screen.getByRole("button", { name: "Deselect Spirit" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.type(screen.getByRole("searchbox", { name: "Search ghosts" }), "missing");
    expect(screen.getByText("No candidates")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Reset evidence" }));
    expect(screen.getByRole("heading", { name: "Spirit" })).toBeVisible();
  }, 15_000);

  it("covers zero evidence, timers, BPM, maps, settings and persistence seams", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await createServices()} />);
    await screen.findByRole("heading", { name: "Candidates" });
    await user.click(screen.getByRole("button", { name: "Enter Zero Evidence" }));
    await user.click(screen.getByRole("button", { name: "Add speed" }));
    expect(screen.getByText(/"metersPerSecond":1.7/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Reset investigation" }));
    expect(screen.queryByRole("heading", { name: "Zero Evidence" })).not.toBeInTheDocument();

    const hud = within(screen.getByRole("region", { name: "Compact HUD" }));
    await user.click(hud.getByRole("button", { name: "Start Hunt" }));
    expect(hud.getByText("running")).toBeVisible();
    await user.click(hud.getByRole("button", { name: "Stop Hunt" }));
    expect(
      within(screen.getByRole("article", { name: "Cooldown timer" })).getByText("running"),
    ).toBeVisible();
    await user.click(hud.getByRole("button", { name: "Reset Cooldown" }));
    expect(
      within(screen.getByRole("article", { name: "Cooldown timer" })).getByText("idle"),
    ).toBeVisible();
    await user.click(hud.getByRole("button", { name: "Start Incense" }));
    await user.click(hud.getByRole("button", { name: "Stop Incense" }));
    await user.click(hud.getByRole("button", { name: "Start BPM" }));
    await waitFor(() => expect(hud.getByRole("button", { name: "Tap BPM" })).toBeEnabled());
    await user.click(hud.getByRole("button", { name: "Tap BPM" }));
    await user.click(hud.getByRole("button", { name: "Stop BPM" }));

    await user.click(screen.getByRole("button", { name: "Maps" }));
    expect(screen.getByRole("img", { name: /map preview/i })).toBeVisible();
    expect(screen.getByTitle("Entry")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Language" }), "es");
    expect(screen.getByRole("heading", { name: "Ajustes" })).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: "Alto contraste" }));
    expect(document.documentElement.dataset.highContrast).toBe("true");
    expect(window.localStorage.length).toBeGreaterThan(0);
  }, 15_000);

  it("reports local-data failures instead of masking offline errors", async () => {
    const services = await createServices();
    const provider = services.provider;
    vi.spyOn(provider, "getGhosts").mockRejectedValue(new Error("offline fixture unavailable"));
    render(<OverlayApp services={services} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("offline fixture unavailable");
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  }, 15_000);
});
