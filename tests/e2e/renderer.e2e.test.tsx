import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BpmAudioSession, createFixtureAudioSourceAdapter } from "@phasmo/bpm";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { MapsJsonDataProvider, WikiJsonDataProvider } from "@phasmo/data";
import { TimerEngine } from "@phasmo/timers";
import { OverlayApp, type OverlayServices } from "@phasmo/ui";
import maps from "../../content/source/maps.json";
import wiki from "../../content/source/wiki.json";
import { createGhostsJsonProvider } from "../support/ghosts-json.ts";

async function createServices(provider = createGhostsJsonProvider()): Promise<OverlayServices> {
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
  };
}

describe("S12 renderer E2E flows", () => {
  beforeEach(() => window.localStorage.clear());

  it("covers startup, evidence states, journal, candidates and reset", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await createServices()} />);
    await screen.findByRole("heading", { name: "Candidatos" });

    const evidence = screen.getByRole("button", { name: /Caja Espectral: Desconocida/i });
    await user.click(evidence);
    expect(screen.getByRole("button", { name: /Caja Espectral: Confirmada/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: /Caja Espectral: Confirmada/i }));
    expect(screen.getByRole("button", { name: /Caja Espectral: Rechazada/i })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Caja Espectral: Rechazada/i }));
    expect(screen.getByRole("button", { name: /Caja Espectral: Desconocida/i })).toBeVisible();

    expect(
      within(screen.getByRole("article", { name: "Espíritu ghost card" })).getByText("Habilidades"),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Seleccionar Espíritu" }));
    expect(screen.getByRole("button", { name: "Deseleccionar Espíritu" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.type(screen.getByRole("searchbox", { name: "Buscar fantasmas" }), "missing");
    expect(screen.getByText("Sin candidatos")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Restablecer evidencias" }));
    expect(screen.getByRole("heading", { name: "Espíritu" })).toBeVisible();
  }, 30_000);

  it("covers zero evidence, timers, BPM, maps, settings and persistence seams", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await createServices()} />);
    await screen.findByRole("heading", { name: "Candidatos" });
    await user.click(screen.getByRole("button", { name: "Entrar en cero evidencias" }));
    await user.click(screen.getByRole("button", { name: "Registrar velocidad" }));
    expect(
      within(screen.getByRole("region", { name: "Cero evidencias" })).getByText("1.7 m/s"),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Restablecer investigación" }));
    expect(screen.queryByRole("heading", { name: "Cero evidencias" })).not.toBeInTheDocument();

    const hud = within(screen.getByRole("region", { name: "HUD compacto" }));
    await user.click(hud.getByRole("button", { name: "Iniciar Cacería" }));
    expect(hud.getByText("En curso")).toBeVisible();
    await user.click(hud.getByRole("button", { name: "Detener Cacería" }));
    expect(
      within(screen.getByRole("article", { name: "Enfriamiento" })).getByText("En curso"),
    ).toBeVisible();
    await user.click(hud.getByRole("button", { name: "Restablecer Enfriamiento" }));
    expect(
      within(screen.getByRole("article", { name: "Enfriamiento" })).getByText("Listo"),
    ).toBeVisible();
    await user.click(hud.getByRole("button", { name: "Iniciar Incienso" }));
    await user.click(hud.getByRole("button", { name: "Detener Incienso" }));
    await user.click(hud.getByRole("button", { name: "Iniciar BPM" }));
    await waitFor(() => expect(hud.getByRole("button", { name: "Marcar BPM" })).toBeEnabled());
    await user.click(hud.getByRole("button", { name: "Marcar BPM" }));
    await user.click(hud.getByRole("button", { name: "Detener BPM" }));

    await user.click(screen.getByRole("button", { name: "Mapas" }));
    expect(screen.getByRole("img", { name: "Mapa 42 Edgefield Road" })).toBeVisible();
    expect(screen.getByText("file_url")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Mapa" }));
    const mapSearch = screen.getByRole("searchbox", { name: "Buscar casa" });
    expect(screen.getByRole("button", { name: "42 Edgefield Road" })).toBeVisible();
    await user.type(mapSearch, "Grafton");
    expect(screen.queryByRole("button", { name: "42 Edgefield Road" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Grafton Farmhouse" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Grafton Farmhouse" }));
    expect(screen.getByRole("img", { name: "Mapa Grafton Farmhouse" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Aumentar zoom" }));
    const resetZoom = screen.getByRole("button", { name: "Restablecer zoom" });
    expect(resetZoom).toHaveTextContent("125%");
    await user.click(resetZoom);
    expect(resetZoom).toHaveTextContent("100%");
    await user.click(screen.getByRole("button", { name: "Ajustes" }));
    expect(screen.getByRole("heading", { name: "Ajustes" })).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: "Alto contraste" }));
    expect(document.documentElement.dataset.highContrast).toBe("true");
    expect(window.localStorage.length).toBeGreaterThan(0);
  }, 30_000);

  it("reports local-data failures instead of masking offline errors", async () => {
    const services = await createServices();
    const provider = services.provider;
    vi.spyOn(provider, "getGhosts").mockRejectedValue(new Error("offline fixture unavailable"));
    render(<OverlayApp services={services} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("offline fixture unavailable");
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeVisible();
  }, 30_000);
});
