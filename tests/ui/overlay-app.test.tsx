import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BpmAudioSession,
  createFixtureAudioOutputAdapter,
  createFixtureAudioSourceAdapter,
  GhostSpeedAudioPlayer,
} from "@phasmo/bpm";
import { CandidateEngine } from "@phasmo/candidate-engine";
import { createGhostsJsonProvider } from "../support/ghosts-json.ts";
import maps from "../../content/source/maps.json";
import wiki from "../../content/source/wiki.json";
import { MapsJsonDataProvider, WikiJsonDataProvider } from "@phasmo/data";
import { MemorySettingsStorage, SettingsStore } from "@phasmo/settings";
import { TimerEngine } from "@phasmo/timers";
import { FakeClock } from "@phasmo/timers";
import type { HotkeyAction } from "@phasmo/domain";
import {
  OverlayApp,
  resolveEscapeAction,
  type OverlayPanelState,
  type OverlayServices,
  type TimerRenderClock,
} from "@phasmo/ui";

class ManualRenderClock implements TimerRenderClock {
  private handler: (() => void) | undefined;

  setInterval(handler: () => void): symbol {
    this.handler = handler;
    return Symbol("render-clock");
  }

  clearInterval(): void {
    this.handler = undefined;
  }

  tick(): void {
    this.handler?.();
  }

  get active(): boolean {
    return this.handler !== undefined;
  }
}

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
  };
}

describe("S8 investigation renderer", () => {
  beforeEach(() => window.localStorage.clear());

  it("cycles evidence through all states and updates candidates", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    expect(await screen.findByRole("heading", { name: "Candidatos" })).toBeVisible();
    const evidence = screen.getByRole("button", { name: /Caja Espectral: Desconocida/i });
    await user.click(evidence);
    expect(screen.getByRole("button", { name: /Caja Espectral: Confirmada/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: /Caja Espectral: Confirmada/i }));
    expect(screen.getByRole("button", { name: /Caja Espectral: Rechazada/i })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.click(screen.getByRole("button", { name: /Caja Espectral: Rechazada/i }));
    expect(screen.getByRole("button", { name: /Caja Espectral: Desconocida/i })).toBeVisible();
    expect(screen.getByText(/\d+ restantes/)).toBeVisible();
  }, 30_000);

  it("renders timer countdowns from one deterministic clock and cleans it up", async () => {
    const clock = new FakeClock();
    const renderClock = new ManualRenderClock();
    const timers = new TimerEngine({
      clock,
      scheduler: { setTimeout: () => Symbol("timer"), clearTimeout: () => undefined },
    });
    const user = userEvent.setup();
    const view = render(
      <OverlayApp services={{ ...(await services()), timers, timerRenderClock: renderClock }} />,
    );
    const hud = within(await screen.findByRole("region", { name: "HUD compacto" }));
    await user.click(hud.getByRole("button", { name: "Iniciar Cacería" }));
    expect(
      within(screen.getByRole("article", { name: "Cacería" })).getByText("1:00"),
    ).toBeVisible();
    clock.advance(1_000);
    renderClock.tick();
    await waitFor(() =>
      expect(
        within(screen.getByRole("article", { name: "Cacería" })).getByText("0:59"),
      ).toBeVisible(),
    );
    expect(renderClock.active).toBe(true);
    view.unmount();
    expect(renderClock.active).toBe(false);
  }, 30_000);

  it("does not intercept Escape or fan out mode changes during gameplay", async () => {
    const setMode = vi.fn(async () => undefined);
    render(
      <OverlayApp
        initialViewMode="compact"
        services={{
          ...(await services()),
          windowPort: {
            setMode,
            getRecoveryState: () => ({ mode: "gameplay", error: null }),
          },
        }}
      />,
    );
    await screen.findByRole("region", { name: "HUD compacto" });

    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    globalThis.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(setMode).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Modo superposición" })).toBeVisible();
  });

  it("keeps source ghost details visible without changing mode or focus", async () => {
    const setMode = vi.fn(async () => undefined);
    const focusPanel = vi.fn(async () => true);
    render(
      <OverlayApp
        services={{
          ...(await services()),
          windowPort: {
            setMode,
            focusPanel,
            getRecoveryState: () => ({ mode: "edit", error: null }),
          },
        }}
      />,
    );
    await screen.findByRole("heading", { name: "Candidatos" });
    expect(
      within(screen.getByRole("article", { name: "Espíritu ghost card" })).getByText("Habilidades"),
    ).toBeVisible();

    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    globalThis.dispatchEvent(event);

    expect(
      within(screen.getByRole("article", { name: "Espíritu ghost card" })).getByText("Habilidades"),
    ).toBeVisible();
    expect(event.defaultPrevented).toBe(false);
    expect(setMode).not.toHaveBeenCalled();
    expect(focusPanel).not.toHaveBeenCalled();
  });

  it("renders source HTML fragments as text and audio controls", async () => {
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidatos" });

    const banshee = screen.getByRole("article", { name: "Banshee ghost card" });
    expect(banshee).toHaveTextContent(/Hay un 33% de probabilidad/);
    expect(banshee).not.toHaveTextContent("<span");
    expect(
      within(banshee).getAllByRole("button", { name: "Reproducir sonido" }).length,
    ).toBeGreaterThan(0);
  });

  it("cancels the fallback drag without persisting a position", async () => {
    const layout = {
      read: vi.fn(async () => ({ x: 0, y: 0 })),
      write: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
    };
    render(
      <OverlayApp
        initialViewMode="compact"
        services={{
          ...(await services()),
          layout,
          windowPort: { getRecoveryState: () => ({ mode: "edit", error: null }) },
        }}
      />,
    );
    await screen.findByRole("region", { name: "HUD compacto" });
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Mover ventana de la superposición" }),
      {
        button: 0,
        clientX: 12,
        clientY: 12,
      },
    );

    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    globalThis.dispatchEvent(event);
    fireEvent.pointerMove(window, { clientX: 32, clientY: 32 });
    fireEvent.pointerUp(window);

    expect(event.defaultPrevented).toBe(true);
    expect(layout.write).not.toHaveBeenCalled();
  });

  it("keeps Escape ownership local when multiple renderers are mounted", async () => {
    const user = userEvent.setup();
    const firstSetMode = vi.fn(async () => undefined);
    const secondSetMode = vi.fn(async () => undefined);
    const first = await services();
    const second = await services();
    render(
      <>
        <OverlayApp
          services={{
            ...first,
            windowPort: {
              setMode: firstSetMode,
              getRecoveryState: () => ({ mode: "edit", error: null }),
            },
          }}
        />
        <OverlayApp
          services={{
            ...second,
            windowPort: {
              setMode: secondSetMode,
              getRecoveryState: () => ({ mode: "edit", error: null }),
            },
          }}
        />
      </>,
    );
    await waitFor(() =>
      expect(screen.getAllByRole("heading", { name: "Candidatos" })).toHaveLength(2),
    );
    const selectButtons = screen.getAllByRole("button", { name: "Seleccionar Espíritu" });
    await user.click(selectButtons[0]!);
    await user.click(selectButtons[1]!);
    expect(screen.getAllByRole("button", { name: "Deseleccionar Espíritu" })).toHaveLength(2);

    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    globalThis.dispatchEvent(event);

    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Deseleccionar Espíritu" })).toHaveLength(1),
    );
    expect(event.defaultPrevented).toBe(true);
    expect(firstSetMode).not.toHaveBeenCalled();
    expect(secondSetMode).not.toHaveBeenCalled();
  });

  it("resolves Escape to local edit actions and never to a gameplay mode action", () => {
    expect(
      resolveEscapeAction({
        mode: "gameplay",
        dragActive: true,
        panelErrorVisible: true,
        selectedGhost: true,
        expandedCount: 1,
        searchActive: true,
      }),
    ).toBe("ignore");
    expect(
      resolveEscapeAction({
        mode: "edit",
        dragActive: true,
        panelErrorVisible: false,
        selectedGhost: false,
        expandedCount: 0,
        searchActive: false,
      }),
    ).toBe("cancel-drag");
    expect(
      resolveEscapeAction({
        mode: "edit",
        dragActive: false,
        panelErrorVisible: false,
        selectedGhost: false,
        expandedCount: 1,
        searchActive: true,
      }),
    ).toBe("collapse-details");
  });

  it("restores pointer input through the native rescue subscription and moves by the drag handle", async () => {
    const setInteractive = vi.fn(async () => undefined);
    const startDragging = vi.fn(async () => undefined);
    let rescue: (() => void) | undefined;
    render(
      <OverlayApp
        initialViewMode="compact"
        services={{
          ...(await services()),
          windowPort: { setInteractive, startDragging },
          interactionRescue: async (handler) => {
            rescue = handler;
            return () => undefined;
          },
        }}
      />,
    );
    await screen.findByRole("region", { name: "HUD compacto" });
    rescue?.();
    await waitFor(() => expect(setInteractive).toHaveBeenLastCalledWith(true));

    const handle = screen.getByRole("button", { name: "Mover ventana de la superposición" });
    fireEvent.pointerDown(handle, { button: 0, clientX: 12, clientY: 12 });
    await waitFor(() => expect(startDragging).toHaveBeenCalledOnce());
  });

  it("keeps startup interactive and explains an unavailable native rescue shortcut", async () => {
    const setInteractive = vi.fn(async () => undefined);
    const setAlwaysOnTop = vi.fn(async () => undefined);
    const interactionRescueStatus = vi.fn(async () => {
      throw new Error("hotkey already owned by another application");
    });
    const settings = new SettingsStore({ storage: new MemorySettingsStorage() });
    settings.save({
      ...settings.load().settings,
      settings: {
        ...settings.load().settings.settings,
        overlay: { ...settings.load().settings.settings.overlay, clickThrough: true },
      },
    });

    render(
      <OverlayApp
        initialViewMode="compact"
        services={{
          ...(await services()),
          settings,
          windowPort: { setInteractive, setAlwaysOnTop },
          interactionRescueStatus,
        }}
      />,
    );
    await screen.findByRole("region", { name: "HUD compacto" });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "No se pudo registrar el atajo de rescate Ctrl+Shift+I",
      );
      expect(screen.getByRole("button", { name: "Modo superposición" })).toBeVisible();
      expect(setInteractive).toHaveBeenCalledWith(true);
      expect(setAlwaysOnTop).toHaveBeenCalledWith(true);
    });
  });

  it("keeps compact HUD controls inside its responsive stage", async () => {
    render(<OverlayApp initialViewMode="compact" services={await services()} />);
    const hud = within(await screen.findByRole("region", { name: "HUD compacto" }));
    expect(
      screen.getByRole("region", { name: "HUD compacto" }).closest(".hud-stage"),
    ).not.toBeNull();
    expect(hud.getByRole("button", { name: "Mover ventana de la superposición" })).toBeVisible();
    expect(hud.getByRole("button", { name: "Iniciar Cacería" })).toBeVisible();
    expect(hud.getByRole("button", { name: "Iniciar Incienso" })).toBeVisible();
    expect(hud.getByRole("button", { name: "Iniciar Enfriamiento" })).toBeVisible();
    expect(hud.getByRole("button", { name: "Iniciar BPM" })).toBeVisible();
  });

  it("renders the Spanish catalog in compact mode and filters real candidates", async () => {
    const user = userEvent.setup();
    const settings = new SettingsStore({ storage: new MemorySettingsStorage() });
    const loaded = settings.load();
    settings.save({
      ...loaded.settings,
      settings: { ...loaded.settings.settings, locale: "es" },
    });
    render(<OverlayApp initialViewMode="compact" services={{ ...(await services()), settings }} />);
    const hud = within(await screen.findByRole("region", { name: "HUD compacto" }));
    expect(hud.getByRole("button", { name: /Caja Espectral: Desconocida/i })).toBeVisible();
    expect(hud.getByRole("heading", { name: "Espíritu" })).toBeVisible();

    const remaining = () => hud.getAllByText(/\d+ restantes/).map((element) => element.textContent);
    const before = remaining();
    await user.click(hud.getByRole("button", { name: /Caja Espectral: Desconocida/i }));
    expect(hud.getByRole("button", { name: /Caja Espectral: Confirmada/i })).toBeVisible();
    expect(remaining()).not.toEqual(before);

    expect(hud.getByText(/Tarda 180s en intentar iniciar/)).toBeVisible();
    const filter = hud.getByRole("searchbox", { name: "Buscar fantasmas" });
    await user.type(filter, "no-such-ghost");
    expect(hud.getByRole("heading", { name: "Sin candidatos" })).toBeVisible();
  });

  it("formats long BPM fractions and keeps the metric on a stable numeric style", async () => {
    const appServices = await services();
    const bpm = new BpmAudioSession(createFixtureAudioSourceAdapter(), { precision: 0.000001 });
    await bpm.start("fixture");
    bpm.tap(1_000);
    bpm.tap(1_487);
    appServices.bpm = bpm;
    render(<OverlayApp initialViewMode="compact" services={appServices} />);

    const hud = within(await screen.findByRole("region", { name: "HUD compacto" }));
    const metric = hud.getByText("123,2");
    expect(metric).toHaveClass("hud-metric-value");
    expect(metric.textContent).toMatch(/^\d+(,\d{1,2})?$/);
  });

  it("supports journal search, selection, and reset", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidatos" });
    expect(
      within(screen.getByRole("article", { name: "Espíritu ghost card" })).getByText("Habilidades"),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Seleccionar Espíritu" }));
    expect(screen.getByRole("button", { name: "Deseleccionar Espíritu" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.type(screen.getByRole("searchbox", { name: "Buscar fantasmas" }), "unknown ghost");
    expect(screen.getByText("Sin candidatos")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Limpiar filtros" }));
    expect(screen.getByRole("heading", { name: /^Esp.*ritu$/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Restablecer evidencias" }));
    expect(screen.getByRole("heading", { name: "Espíritu" })).toBeVisible();
  });

  it("shows evidence icons and previews the selected ghost's footsteps", async () => {
    const output = createFixtureAudioOutputAdapter();
    const player = new GhostSpeedAudioPlayer(output);
    const user = userEvent.setup();
    render(<OverlayApp services={{ ...(await services()), ghostAudio: player }} />);
    await screen.findByRole("heading", { name: "Candidatos" });

    const spiritCard = screen.getByRole("article", { name: "Espíritu ghost card" });
    expect(spiritCard.querySelectorAll(".ghost-evidence-icon")).toHaveLength(3);
    expect(spiritCard.querySelector(".ghost-info-heading__icon")).toHaveAttribute(
      "src",
      expect.stringContaining("fantasma.png"),
    );
    expect(spiritCard.querySelector(".ghost-footstep-button .audio-icon")).toHaveAttribute(
      "src",
      expect.stringContaining("audio.png"),
    );

    await user.click(screen.getByRole("button", { name: "Escuchar los pasos de Espíritu" }));
    await waitFor(() => expect(output.playCount).toBe(1));
  });

  it("runs zero-evidence observations and restores the clean state", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidatos" });
    const evidence = screen.getByRole("button", { name: /Caja Espectral: Desconocida/i });
    await user.click(evidence);
    await user.click(screen.getByRole("button", { name: "Entrar en cero evidencias" }));
    const zeroEvidence = screen.getByRole("region", { name: "Cero evidencias" });
    expect(screen.getByRole("heading", { name: "Cero evidencias" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Registrar velocidad" }));
    expect(within(zeroEvidence).getByText("Velocidad (m/s)")).toBeVisible();
    expect(within(zeroEvidence).getByText("1.7 m/s")).toBeVisible();
    const testSearch = within(zeroEvidence).getByRole("combobox", {
      name: "Prueba de cero evidencias",
    });
    await user.click(testSearch);
    await user.type(testSearch, "Hantu");
    expect(within(zeroEvidence).getAllByRole("option").length).toBeGreaterThan(0);
    const firstTest = within(zeroEvidence).getAllByRole("option")[0];
    expect(firstTest).toBeTruthy();
    await user.click(firstTest!);
    await user.click(within(zeroEvidence).getByRole("button", { name: "Registrar prueba" }));
    expect(within(zeroEvidence).getByText(/observada\)/)).toBeVisible();
    await user.click(
      within(zeroEvidence).getByRole("button", { name: "Eliminar observación 2" }),
    );
    await user.click(
      within(zeroEvidence).getByRole("button", { name: "Eliminar observación 1" }),
    );
    expect(within(zeroEvidence).getByText("Aún no hay observaciones.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Salir de cero evidencias" }));
    expect(screen.queryByRole("heading", { name: "Cero evidencias" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Caja Espectral: Desconocida/i })).toBeVisible();
  });

  it("exposes typed timer and BPM state in the HUD", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidatos" });
    const hud = within(screen.getByRole("region", { name: "HUD compacto" }));
    await user.click(hud.getByRole("button", { name: "Iniciar Cacería" }));
    expect(hud.getByText("En curso")).toBeVisible();
    await user.click(hud.getByRole("button", { name: "Iniciar BPM" }));
    await waitFor(() => expect(hud.getByRole("button", { name: "Marcar BPM" })).toBeEnabled());
    await user.click(hud.getByRole("button", { name: "Marcar BPM" }));
    expect(hud.getByText("BPM")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "HUD compacto" }));
    expect(screen.getByRole("heading", { name: "HUD compacto" })).toBeVisible();
  });

  it("persists locale and accessibility preferences without changing mechanics", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidatos" });
    await user.click(screen.getByRole("button", { name: "Ajustes" }));
    expect(screen.getByRole("heading", { name: "Ajustes" })).toBeVisible();
    expect(document.documentElement.lang).toBe("es");
    expect(document.documentElement.dir).toBe("ltr");
    await user.click(screen.getByRole("checkbox", { name: "Alto contraste" }));
    expect(document.documentElement.dataset.highContrast).toBe("true");
    await user.click(screen.getByRole("button", { name: "Diario" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Candidatos" })).toBeVisible());
    expect(screen.getByRole("heading", { name: "Candidatos" })).toBeVisible();
    expect(screen.getByText("Espíritu")).toBeVisible();
    expect(screen.getByText("Espíritu")).toBeVisible();
  });

  it("exposes configurable global hotkeys and captures combinations from the keyboard", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidatos" });
    await user.click(screen.getByRole("button", { name: "Ajustes" }));

    const startHunt = screen.getByRole("textbox", { name: "Iniciar/pausar temporizador de cacería" });
    expect(startHunt).toHaveValue("F6");
    fireEvent.keyDown(startHunt, { key: "F1", ctrlKey: true, altKey: true });
    expect(startHunt).toHaveValue("CTRL+ALT+F1");
  });

  it("keeps interactive seams keyboard and screen-reader discoverable", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidatos" });
    const buttons = screen.getAllByRole("button");
    expect(
      buttons.every((button) =>
        (button.getAttribute("aria-label") ?? button.textContent ?? "").trim(),
      ),
    ).toBe(true);
    await user.tab();
    expect(document.activeElement).toBeInstanceOf(HTMLElement);
    await user.keyboard("j");
    expect(screen.getByRole("heading", { name: "Candidatos" })).toBeVisible();
  });

  it("renders seven independent panel surfaces with stable accessible controls", async () => {
    render(<OverlayApp initialViewMode="panels" services={await services()} />);
    await screen.findByRole("region", { name: "Panel de evidencias" });
    for (const title of [
      "Cacería (temporizador)",
      "Incienso (temporizador)",
      "Enfriamiento (temporizador)",
    ]) {
      expect(screen.getByRole("region", { name: title })).toBeVisible();
    }
    expect(screen.getByRole("region", { name: "Panel de BPM" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Panel de controles" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Contraer Panel de evidencias" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: "Mover Cacería (temporizador)" })).toBeVisible();

    for (const title of [
      "Panel de evidencias",
      "Cacería (temporizador)",
      "Incienso (temporizador)",
      "Enfriamiento (temporizador)",
      "Panel de BPM",
      "Panel de controles",
    ]) {
      const panel = screen.getByRole("region", { name: title });
      const header = panel.querySelector("header");
      expect(header).not.toBeNull();
      expect(within(header as HTMLElement).getAllByRole("button")).toHaveLength(3);
      expect(
        within(header as HTMLElement).getByRole("button", { name: `Mover ${title}` }),
      ).toBeVisible();
    }
  });

  it("keeps collapsed and hidden panels recoverable through controls", async () => {
    const user = userEvent.setup();
    const setPanelCollapsed = vi.fn(async () => undefined);
    const setPanelVisible = vi.fn(async () => undefined);
    render(
      <OverlayApp
        initialViewMode="panels"
        services={{ ...(await services()), windowPort: { setPanelCollapsed, setPanelVisible } }}
      />,
    );
    await screen.findByRole("region", { name: "Panel de evidencias" });
    await user.click(screen.getByRole("button", { name: "Contraer Panel de evidencias" }));
    expect(setPanelCollapsed).toHaveBeenCalledWith("evidence", true);
    expect(screen.getByRole("button", { name: "Expandir Panel de evidencias" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    const collapsedPanel = screen.getByRole("region", { name: "Panel de evidencias" });
    expect(collapsedPanel.querySelector(".distributed-panel__body")).toBeNull();
    expect(collapsedPanel.querySelector("header")).toBeVisible();
    expect(collapsedPanel.querySelector("header")?.querySelectorAll("button")).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Ocultar Cacería (temporizador)" }));
    expect(setPanelVisible).toHaveBeenCalledWith("timer-hunt", false);
    expect(
      screen.queryByRole("region", { name: "Cacería (temporizador)" }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Mostrar panel de Cacería (temporizador)" }),
    );
    expect(setPanelVisible).toHaveBeenLastCalledWith("timer-hunt", true);
    expect(screen.getByRole("region", { name: "Cacería (temporizador)" })).toBeVisible();
  });

  it("exposes horizontal resize for the resizable content panels", async () => {
    const resizePanel = vi.fn(async () => ({ x: 0, y: 0, width: 424, height: 200 }));
    render(
      <OverlayApp
        initialViewMode="panels"
        services={{ ...(await services()), windowPort: { resizePanel } }}
      />,
    );

    for (const [title, id] of [
      ["Panel de evidencias", "evidence"],
      ["Panel de BPM", "bpm"],
      ["Panel de controles", "controls"],
      ["Mapas", "maps"],
    ] as const) {
      const panel =
        title === "Mapas"
          ? ((document.querySelector(".distributed-panel-maps") as HTMLElement | null) ??
            (await screen.findByRole("region", { name: title })))
          : await screen.findByRole("region", { name: title });
      fireEvent.keyDown(
        within(panel).getByRole("button", { name: `Cambiar tamaño de ${title}` }),
        { key: "ArrowRight" },
      );
      await waitFor(() => expect(resizePanel).toHaveBeenCalledWith(id, 424, 200));
    }
  });

  it("exposes hotkey settings from the controls panel", async () => {
    const user = userEvent.setup();
    render(<OverlayApp initialViewMode="panels" services={await services()} />);
    const controls = await screen.findByRole("region", { name: "Panel de controles" });
    expect(within(controls).getByText(/CTRL\+SHIFT\+O/)).toBeVisible();
    await user.click(within(controls).getByText("Atajos de teclado", { selector: "summary" }));
    const huntShortcut = within(controls).getByRole("textbox", {
      name: "Iniciar/pausar temporizador de cacería",
    });
    expect(huntShortcut).toHaveValue("F6");
    fireEvent.keyDown(huntShortcut, { key: "F1", ctrlKey: true, altKey: true });
    expect(huntShortcut).toHaveValue("CTRL+ALT+F1");
  });

  it("toggles an individual panel with its configured visibility shortcut", async () => {
    let shortcutHandler: ((action: HotkeyAction) => void) | undefined;
    const runtimeShortcut = vi.fn(async (handler: (action: HotkeyAction) => void) => {
      shortcutHandler = handler;
      return () => undefined;
    });
    const setPanelVisible = vi.fn(async () => undefined);
    render(
      <OverlayApp
        initialViewMode="panels"
        panelId="evidence"
        services={{ ...(await services()), runtimeShortcut, windowPort: { setPanelVisible } }}
      />,
    );
    await screen.findByRole("region", { name: "Panel de evidencias" });
    await waitFor(() => expect(runtimeShortcut).toHaveBeenCalled());

    await act(async () => shortcutHandler?.("hide-evidence"));
    await waitFor(() => expect(setPanelVisible).toHaveBeenNthCalledWith(1, "evidence", false));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Panel de evidencias" })).toBeNull(),
    );
    await waitFor(() => expect(runtimeShortcut).toHaveBeenCalledTimes(2));

    await act(async () => shortcutHandler?.("hide-evidence"));
    await waitFor(() => expect(setPanelVisible).toHaveBeenNthCalledWith(2, "evidence", true));
  });

  it("routes runtime shortcuts to the active timer panel", async () => {
    let shortcutHandler: ((action: HotkeyAction) => void) | undefined;
    const runtimeShortcut = vi.fn(async (handler: (action: HotkeyAction) => void) => {
      shortcutHandler = handler;
      return () => undefined;
    });
    render(
      <OverlayApp
        initialViewMode="panels"
        panelId="timer-hunt"
        services={{ ...(await services()), runtimeShortcut }}
      />,
    );
    await screen.findByRole("region", { name: "Cacería (temporizador)" });
    await waitFor(() => expect(runtimeShortcut).toHaveBeenCalledOnce());

    await act(async () => shortcutHandler?.("reset-hunt"));
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => shortcutHandler?.("toggle-hunt"));
    expect(screen.getByText("En curso")).toBeVisible();
    await act(async () => shortcutHandler?.("toggle-hunt"));
    expect(screen.getByText("Pausado")).toBeVisible();
    await act(async () => shortcutHandler?.("toggle-hunt"));
    expect(screen.getByText("En curso")).toBeVisible();
    await act(async () => shortcutHandler?.("reset-hunt"));
    expect(screen.getByText("Listo")).toBeVisible();
  });

  it("uses native panel controller calls for mode, focus, and drag", async () => {
    const user = userEvent.setup();
    const setMode = vi.fn(async () => undefined);
    const focusPanel = vi.fn(async () => true);
    const startPanelDragging = vi.fn(async () => true);
    render(
      <OverlayApp
        initialViewMode="panels"
        services={{
          ...(await services()),
          windowPort: { setMode, focusPanel, startPanelDragging },
        }}
      />,
    );
    await screen.findByRole("region", { name: "Panel de evidencias" });
    fireEvent.focus(screen.getByRole("region", { name: "Panel de BPM" }));
    expect(focusPanel).toHaveBeenCalledWith("bpm");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Mover Panel de evidencias" }), {
      button: 0,
    });
    expect(startPanelDragging).toHaveBeenCalledWith("evidence");
    await user.click(screen.getByRole("button", { name: "Modo de juego" }));
    await waitFor(() => expect(setMode).toHaveBeenCalledWith("gameplay"));
    expect(screen.getByRole("status")).toHaveTextContent("Modo de juego");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Mover Panel de evidencias" }), {
      button: 0,
    });
    expect(startPanelDragging).toHaveBeenCalledTimes(1);
  });

  it("waits for native drag final state instead of persisting stale pre-drag bounds", async () => {
    const startPanelDragging = vi.fn(async () => true);
    const persistLayout = vi.fn(async () => undefined);
    let publishState: ((state: OverlayPanelState) => void) | undefined;
    const applyState = vi.fn();
    render(
      <OverlayApp
        initialViewMode="panels"
        services={{
          ...(await services()),
          windowPort: {
            startPanelDragging,
            persistLayout,
            applyState,
            subscribeState: async (handler) => {
              publishState = handler;
              return () => undefined;
            },
          },
        }}
      />,
    );
    await screen.findByRole("region", { name: "Panel de evidencias" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Mover Panel de evidencias" }), {
      button: 0,
    });
    await waitFor(() => expect(startPanelDragging).toHaveBeenCalledWith("evidence"));
    expect(persistLayout).not.toHaveBeenCalled();

    const finalBounds = { x: 640, y: 720, width: 360, height: 420 };
    const finalState: OverlayPanelState = {
      mode: "edit",
      layout: null,
      panels: {
        evidence: { bounds: finalBounds, visible: false, collapsed: false, alwaysOnTop: true },
        "timer-hunt": {
          bounds: { x: 500, y: 24, width: 300, height: 240 },
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        "timer-incense": {
          bounds: { x: 810, y: 24, width: 300, height: 240 },
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        "timer-cooldown": {
          bounds: { x: 1120, y: 24, width: 300, height: 240 },
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        bpm: {
          bounds: { x: 24, y: 836, width: 280, height: 180 },
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        controls: {
          bounds: { x: 1576, y: 856, width: 320, height: 160 },
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
        maps: {
          bounds: { x: 800, y: 300, width: 1000, height: 720 },
          visible: true,
          collapsed: false,
          alwaysOnTop: true,
        },
      },
    };
    publishState?.(finalState);
    await waitFor(() => {
      expect(applyState).toHaveBeenCalledWith(finalState);
    });
    expect(screen.getByRole("button", { name: "Mostrar panel de Evidencias" })).toBeVisible();
  });

  it("shows recoverable panel errors instead of claiming a hide succeeded", async () => {
    const user = userEvent.setup();
    const setPanelVisible = vi.fn(async () => {
      throw new Error("ocultar panel no disponible");
    });
    render(
      <OverlayApp
        initialViewMode="panels"
        services={{ ...(await services()), windowPort: { setPanelVisible } }}
      />,
    );
    await screen.findByRole("region", { name: "Panel de evidencias" });
    await user.click(screen.getByRole("button", { name: "Ocultar Panel de evidencias" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("ocultar panel no disponible"),
    );
    expect(screen.getByRole("region", { name: "Panel de evidencias" })).toBeVisible();
  });

  it("formats BPM to at most two decimals in the BPM panel", async () => {
    const appServices = await services();
    const bpm = new BpmAudioSession(createFixtureAudioSourceAdapter(), { precision: 0.000001 });
    await bpm.start("fixture");
    bpm.tap(1_000);
    bpm.tap(1_487);
    appServices.bpm = bpm;
    render(<OverlayApp initialViewMode="panels" services={appServices} />);
    const panel = await screen.findByRole("region", { name: "Panel de BPM" });
    const metric = within(panel).getByText("123,2");
    expect(metric.textContent).toMatch(/^\d+(,\d{1,2})?$/);
  });

  it("exposes keyboard vertical resize and keeps panel actions discoverable", async () => {
    const resizePanelVertically = vi.fn(async () => ({ x: 0, y: 0, width: 360, height: 224 }));
    render(
      <OverlayApp
        initialViewMode="panels"
        services={{ ...(await services()), windowPort: { resizePanelVertically } }}
      />,
    );
    const panel = await screen.findByRole("region", { name: "Cacería (temporizador)" });
    const resize = within(panel).getByRole("button", {
      name: "Cambiar altura de Cacería (temporizador)",
    });
    fireEvent.keyDown(resize, { key: "ArrowDown" });
    await waitFor(() => expect(resizePanelVertically).toHaveBeenCalledWith("timer-hunt", 224));
  });

  it("resizes a panel while dragging its resize handle", async () => {
    const resizePanelVertically = vi.fn(async () => ({ x: 0, y: 0, width: 360, height: 224 }));
    render(
      <OverlayApp
        initialViewMode="panels"
        services={{ ...(await services()), windowPort: { resizePanelVertically } }}
      />,
    );
    const panel = await screen.findByRole("region", { name: "Cacería (temporizador)" });
    const resize = within(panel).getByRole("button", {
      name: "Cambiar altura de Cacería (temporizador)",
    });

    fireEvent.click(resize);
    expect(resizePanelVertically).not.toHaveBeenCalled();

    fireEvent.pointerDown(resize, { button: 0, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(window, { clientY: 140, pointerId: 1 });
    fireEvent.pointerUp(window, { clientY: 140, pointerId: 1 });

    await waitFor(() => expect(resizePanelVertically).toHaveBeenLastCalledWith("timer-hunt", 240));
  });

  it("keeps a controls drag valid when the pointer crosses the minimum height", async () => {
    const resizePanel = vi.fn(async () => ({ x: 0, y: 0, width: 320, height: 160 }));
    render(
      <OverlayApp
        initialViewMode="panels"
        services={{ ...(await services()), windowPort: { resizePanel } }}
      />,
    );
    const controls = await screen.findByRole("region", { name: "Panel de controles" });
    const resize = within(controls).getByRole("button", {
      name: "Cambiar tamaño de Panel de controles",
    });

    fireEvent.pointerDown(resize, { button: 0, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(window, { clientY: -200, pointerId: 1 });

    await waitFor(() => expect(resizePanel).toHaveBeenLastCalledWith("controls", 400, 1));
    expect(
      screen.queryByText("Requested panel height must be a positive integer"),
    ).not.toBeInTheDocument();
  });

  it("plays and stops a local ghost-speed preview from settings", async () => {
    const output = createFixtureAudioOutputAdapter();
    const player = new GhostSpeedAudioPlayer(output);
    const user = userEvent.setup();
    render(<OverlayApp services={{ ...(await services()), ghostAudio: player }} />);
    await screen.findByRole("heading", { name: "Candidatos" });
    await user.click(screen.getByRole("button", { name: "Ajustes" }));
    await user.click(screen.getByRole("button", { name: "Previsualizar pisadas" }));
    await waitFor(() => expect(output.playCount).toBe(1));
    await user.click(screen.getByRole("button", { name: "Detener pisadas" }));
    await waitFor(() => expect(output.stopCount).toBe(1));
  });
});
