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
import { LocalDataProvider } from "@phasmo/data";
import snapshot from "../../content/snapshots/normalized-content.json";
import assetManifest from "../../assets-manifest.json";
import { OfflineMapService } from "@phasmo/maps";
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
  const provider = new LocalDataProvider(snapshot);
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

describe("S8 investigation renderer", () => {
  beforeEach(() => window.localStorage.clear());

  it("cycles evidence through all states and updates candidates", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    expect(await screen.findByRole("heading", { name: "Candidates" })).toBeVisible();
    const evidence = screen.getByRole("button", { name: /Spirit Box: Unknown/i });
    await user.click(evidence);
    expect(screen.getByRole("button", { name: /Spirit Box: Confirmed/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: /Spirit Box: Confirmed/i }));
    expect(screen.getByRole("button", { name: /Spirit Box: Rejected/i })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.click(screen.getByRole("button", { name: /Spirit Box: Rejected/i }));
    expect(screen.getByRole("button", { name: /Spirit Box: Unknown/i })).toBeVisible();
    expect(screen.getByText(/\d+ remaining/)).toBeVisible();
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
    const hud = within(await screen.findByRole("region", { name: "Compact HUD" }));
    await user.click(hud.getByRole("button", { name: "Start Hunt" }));
    expect(
      within(screen.getByRole("article", { name: "Hunt timer" })).getByText("1:00"),
    ).toBeVisible();
    clock.advance(1_000);
    renderClock.tick();
    await waitFor(() =>
      expect(
        within(screen.getByRole("article", { name: "Hunt timer" })).getByText("0:59"),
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
    await screen.findByRole("region", { name: "Compact HUD" });

    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    globalThis.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(setMode).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Overlay mode" })).toBeVisible();
  });

  it("cancels edit transients without changing mode or focus", async () => {
    const user = userEvent.setup();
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
    await screen.findByRole("heading", { name: "Candidates" });
    await user.click(screen.getByRole("button", { name: "Expand Spirit" }));
    expect(screen.getByText("Abilities")).toBeVisible();

    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    globalThis.dispatchEvent(event);

    await waitFor(() => expect(screen.queryByText("Abilities")).not.toBeInTheDocument());
    expect(event.defaultPrevented).toBe(true);
    expect(setMode).not.toHaveBeenCalled();
    expect(focusPanel).not.toHaveBeenCalled();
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
    await screen.findByRole("region", { name: "Compact HUD" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Move overlay window" }), {
      button: 0,
      clientX: 12,
      clientY: 12,
    });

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
      expect(screen.getAllByRole("heading", { name: "Candidates" })).toHaveLength(2),
    );
    const selectButtons = screen.getAllByRole("button", { name: "Select Spirit" });
    await user.click(selectButtons[0]!);
    await user.click(selectButtons[1]!);
    expect(screen.getAllByRole("button", { name: "Deselect Spirit" })).toHaveLength(2);

    const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    globalThis.dispatchEvent(event);

    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Deselect Spirit" })).toHaveLength(1),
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
    await screen.findByRole("region", { name: "Compact HUD" });
    rescue?.();
    await waitFor(() => expect(setInteractive).toHaveBeenLastCalledWith(true));

    const handle = screen.getByRole("button", { name: "Move overlay window" });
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
    await screen.findByRole("region", { name: "Compact HUD" });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "No se pudo registrar el atajo de rescate Ctrl+Shift+I",
      );
      expect(screen.getByRole("button", { name: "Overlay mode" })).toBeVisible();
      expect(setInteractive).toHaveBeenCalledWith(true);
      expect(setAlwaysOnTop).toHaveBeenCalledWith(true);
    });
  });

  it("keeps compact HUD controls inside its responsive stage", async () => {
    render(<OverlayApp initialViewMode="compact" services={await services()} />);
    const hud = within(await screen.findByRole("region", { name: "Compact HUD" }));
    expect(
      screen.getByRole("region", { name: "Compact HUD" }).closest(".hud-stage"),
    ).not.toBeNull();
    expect(hud.getByRole("button", { name: "Move overlay window" })).toBeVisible();
    expect(hud.getByRole("button", { name: "Start Hunt" })).toBeVisible();
    expect(hud.getByRole("button", { name: "Start Incense" })).toBeVisible();
    expect(hud.getByRole("button", { name: "Start Cooldown" })).toBeVisible();
    expect(hud.getByRole("button", { name: "Start BPM" })).toBeVisible();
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
    const hud = within(await screen.findByRole("region", { name: "Compact HUD" }));
    expect(hud.getByRole("button", { name: /Caja espiritual: Desconocida/i })).toBeVisible();
    expect(hud.getByRole("heading", { name: "Espíritu" })).toBeVisible();

    const remaining = () => hud.getAllByText(/\d+ remaining/).map((element) => element.textContent);
    const before = remaining();
    await user.click(hud.getByRole("button", { name: /Caja espiritual: Desconocida/i }));
    expect(hud.getByRole("button", { name: /Caja espiritual: Confirmada/i })).toBeVisible();
    expect(remaining()).not.toEqual(before);

    await user.click(hud.getByRole("button", { name: "Expand Espíritu" }));
    expect(hud.getByText(/Usa primero las tres evidencias y después prueba:/)).toBeVisible();
    const filter = hud.getByRole("searchbox", { name: "Filter ghosts" });
    await user.type(filter, "no-such-ghost");
    expect(hud.getByRole("heading", { name: "No candidates" })).toBeVisible();
  });

  it("formats long BPM fractions and keeps the metric on a stable numeric style", async () => {
    const appServices = await services();
    const bpm = new BpmAudioSession(createFixtureAudioSourceAdapter(), { precision: 0.000001 });
    await bpm.start("fixture");
    bpm.tap(1_000);
    bpm.tap(1_487);
    appServices.bpm = bpm;
    render(<OverlayApp initialViewMode="compact" services={appServices} />);

    const hud = within(await screen.findByRole("region", { name: "Compact HUD" }));
    const metric = hud.getByText("123.2");
    expect(metric).toHaveClass("hud-metric-value");
    expect(metric.textContent).toMatch(/^\d+(\.\d{1,2})?$/);
  });

  it("supports journal search, selection, expansion, and reset", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidates" });
    await user.click(screen.getByRole("button", { name: "Expand Spirit" }));
    expect(screen.getByText("Abilities")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Select Spirit" }));
    expect(screen.getByRole("button", { name: "Deselect Spirit" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.type(screen.getByRole("searchbox", { name: "Search ghosts" }), "unknown ghost");
    expect(screen.getByText("No candidates")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Reset evidence" }));
    expect(screen.getByRole("heading", { name: "Spirit" })).toBeVisible();
  });

  it("shows evidence icons and previews the selected ghost's footsteps", async () => {
    const output = createFixtureAudioOutputAdapter();
    const player = new GhostSpeedAudioPlayer(output);
    const user = userEvent.setup();
    render(<OverlayApp services={{ ...(await services()), ghostAudio: player }} />);
    await screen.findByRole("heading", { name: "Candidates" });

    const spiritCard = screen.getByRole("article", { name: "Spirit ghost card" });
    expect(spiritCard.querySelectorAll(".ghost-evidence-icon")).toHaveLength(3);
    expect(spiritCard.querySelector(".ghost-info-heading__icon")).toHaveAttribute(
      "src",
      expect.stringContaining("fantasma.png"),
    );
    expect(spiritCard.querySelector(".ghost-footstep-button .audio-icon")).toHaveAttribute(
      "src",
      expect.stringContaining("audio.png"),
    );

    await user.click(screen.getByRole("button", { name: "Hear Spirit footsteps" }));
    await waitFor(() => expect(output.playCount).toBe(1));
  });

  it("runs zero-evidence observations and restores the clean state", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidates" });
    await user.click(screen.getByRole("button", { name: "Enter Zero Evidence" }));
    expect(screen.getByRole("heading", { name: "Zero Evidence" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add speed" }));
    expect(screen.getByText("Speed")).toBeVisible();
    expect(screen.getByText(/"metersPerSecond":1.7/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Reset investigation" }));
    expect(screen.queryByRole("heading", { name: "Zero Evidence" })).not.toBeInTheDocument();
  });

  it("exposes typed timer and BPM state in the HUD", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidates" });
    const hud = within(screen.getByRole("region", { name: "Compact HUD" }));
    await user.click(hud.getByRole("button", { name: "Start Hunt" }));
    expect(hud.getByText("running")).toBeVisible();
    await user.click(hud.getByRole("button", { name: "Start BPM" }));
    await waitFor(() => expect(hud.getByRole("button", { name: "Tap BPM" })).toBeEnabled());
    await user.click(hud.getByRole("button", { name: "Tap BPM" }));
    expect(hud.getByText("BPM")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Compact HUD" }));
    expect(screen.getByRole("heading", { name: "Compact HUD" })).toBeVisible();
  });

  it("persists locale and accessibility preferences without changing mechanics", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidates" });
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const language = screen.getByRole("combobox", { name: "Language" });
    await user.selectOptions(language, "es");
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
    await screen.findByRole("heading", { name: "Candidates" });
    await user.click(screen.getByRole("button", { name: "Settings" }));

    const startHunt = screen.getByRole("textbox", { name: "Start hunt timer" });
    expect(startHunt).toHaveValue("F6");
    fireEvent.keyDown(startHunt, { key: "F1", ctrlKey: true, altKey: true });
    expect(startHunt).toHaveValue("CTRL+ALT+F1");
  });

  it("keeps interactive seams keyboard and screen-reader discoverable", async () => {
    const user = userEvent.setup();
    render(<OverlayApp services={await services()} />);
    await screen.findByRole("heading", { name: "Candidates" });
    const buttons = screen.getAllByRole("button");
    expect(
      buttons.every((button) =>
        (button.getAttribute("aria-label") ?? button.textContent ?? "").trim(),
      ),
    ).toBe(true);
    await user.tab();
    expect(document.activeElement).toBeInstanceOf(HTMLElement);
    await user.keyboard("j");
    expect(screen.getByRole("heading", { name: "Candidates" })).toBeVisible();
  });

  it("renders six independent panel surfaces with stable accessible controls", async () => {
    render(<OverlayApp initialViewMode="panels" services={await services()} />);
    await screen.findByRole("region", { name: "Evidence and candidates" });
    for (const title of ["Hunt timer", "Incense timer", "Cooldown timer"]) {
      expect(screen.getByRole("region", { name: title })).toBeVisible();
    }
    expect(screen.getByRole("region", { name: "BPM and movement" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Controls" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Collapse Evidence and candidates" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Move Hunt timer panel" })).toBeVisible();

    for (const title of [
      "Evidence and candidates",
      "Hunt timer",
      "Incense timer",
      "Cooldown timer",
      "BPM and movement",
      "Controls",
    ]) {
      const panel = screen.getByRole("region", { name: title });
      const header = panel.querySelector("header");
      expect(header).not.toBeNull();
      expect(within(header as HTMLElement).getAllByRole("button")).toHaveLength(3);
      expect(
        within(header as HTMLElement).getByRole("button", { name: `Move ${title} panel` }),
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
    await screen.findByRole("region", { name: "Evidence and candidates" });
    await user.click(screen.getByRole("button", { name: "Collapse Evidence and candidates" }));
    expect(setPanelCollapsed).toHaveBeenCalledWith("evidence", true);
    expect(screen.getByRole("button", { name: "Expand Evidence and candidates" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    const collapsedPanel = screen.getByRole("region", { name: "Evidence and candidates" });
    expect(collapsedPanel.querySelector(".distributed-panel__body")).toBeNull();
    expect(collapsedPanel.querySelector("header")).toBeVisible();
    expect(collapsedPanel.querySelector("header")?.querySelectorAll("button")).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Hide Hunt timer" }));
    expect(setPanelVisible).toHaveBeenCalledWith("timer-hunt", false);
    expect(screen.queryByRole("region", { name: "Hunt timer" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show Hunt timer panel" }));
    expect(setPanelVisible).toHaveBeenLastCalledWith("timer-hunt", true);
    expect(screen.getByRole("region", { name: "Hunt timer" })).toBeVisible();
  });

  it("exposes hotkey settings from the controls panel", async () => {
    const user = userEvent.setup();
    render(<OverlayApp initialViewMode="panels" services={await services()} />);
    const controls = await screen.findByRole("region", { name: "Controls" });
    await user.click(within(controls).getByText("Hotkeys", { selector: "summary" }));
    const huntShortcut = within(controls).getByRole("textbox", { name: "Start hunt timer" });
    expect(huntShortcut).toHaveValue("F6");
    fireEvent.keyDown(huntShortcut, { key: "F1", ctrlKey: true, altKey: true });
    expect(huntShortcut).toHaveValue("CTRL+ALT+F1");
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
    await screen.findByRole("region", { name: "Hunt timer" });
    await waitFor(() => expect(runtimeShortcut).toHaveBeenCalledOnce());

    await act(async () => shortcutHandler?.("start-hunt"));
    expect(screen.getByText("running")).toBeVisible();
    await act(async () => shortcutHandler?.("stop-hunt"));
    expect(screen.getByText("idle")).toBeVisible();
    await act(async () => shortcutHandler?.("reset-hunt"));
    expect(screen.getByText("idle")).toBeVisible();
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
    await screen.findByRole("region", { name: "Evidence and candidates" });
    fireEvent.focus(screen.getByRole("region", { name: "BPM and movement" }));
    expect(focusPanel).toHaveBeenCalledWith("bpm");
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Move Evidence and candidates panel" }),
      {
        button: 0,
      },
    );
    expect(startPanelDragging).toHaveBeenCalledWith("evidence");
    await user.click(screen.getByRole("button", { name: "Enter Gameplay mode" }));
    await waitFor(() => expect(setMode).toHaveBeenCalledWith("gameplay"));
    expect(screen.getByRole("status")).toHaveTextContent("Gameplay mode");
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Move Evidence and candidates panel" }),
      {
        button: 0,
      },
    );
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
    await screen.findByRole("region", { name: "Evidence and candidates" });
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Move Evidence and candidates panel" }),
      {
        button: 0,
      },
    );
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
      },
    };
    publishState?.(finalState);
    await waitFor(() => {
      expect(applyState).toHaveBeenCalledWith(finalState);
    });
    expect(screen.getByRole("button", { name: "Show evidence panel" })).toBeVisible();
  });

  it("shows recoverable panel errors instead of claiming a hide succeeded", async () => {
    const user = userEvent.setup();
    const setPanelVisible = vi.fn(async () => {
      throw new Error("native hide unavailable");
    });
    render(
      <OverlayApp
        initialViewMode="panels"
        services={{ ...(await services()), windowPort: { setPanelVisible } }}
      />,
    );
    await screen.findByRole("region", { name: "Evidence and candidates" });
    await user.click(screen.getByRole("button", { name: "Hide Evidence and candidates" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("native hide unavailable"),
    );
    expect(screen.getByRole("region", { name: "Evidence and candidates" })).toBeVisible();
  });

  it("formats BPM to at most two decimals in the BPM panel", async () => {
    const appServices = await services();
    const bpm = new BpmAudioSession(createFixtureAudioSourceAdapter(), { precision: 0.000001 });
    await bpm.start("fixture");
    bpm.tap(1_000);
    bpm.tap(1_487);
    appServices.bpm = bpm;
    render(<OverlayApp initialViewMode="panels" services={appServices} />);
    const panel = await screen.findByRole("region", { name: "BPM and movement" });
    const metric = within(panel).getByText("123.2");
    expect(metric.textContent).toMatch(/^\d+(\.\d{1,2})?$/);
  });

  it("exposes keyboard vertical resize and keeps panel actions discoverable", async () => {
    const resizePanelVertically = vi.fn(async () => ({ x: 0, y: 0, width: 360, height: 224 }));
    render(
      <OverlayApp
        initialViewMode="panels"
        services={{ ...(await services()), windowPort: { resizePanelVertically } }}
      />,
    );
    const panel = await screen.findByRole("region", { name: "Hunt timer" });
    const resize = within(panel).getByRole("button", { name: "Resize Hunt timer vertically" });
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
    const panel = await screen.findByRole("region", { name: "Hunt timer" });
    const resize = within(panel).getByRole("button", { name: "Resize Hunt timer vertically" });

    fireEvent.click(resize);
    expect(resizePanelVertically).not.toHaveBeenCalled();

    fireEvent.pointerDown(resize, { button: 0, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(window, { clientY: 140, pointerId: 1 });
    fireEvent.pointerUp(window, { clientY: 140, pointerId: 1 });

    await waitFor(() => expect(resizePanelVertically).toHaveBeenLastCalledWith("timer-hunt", 240));
  });

  it("plays and stops a local ghost-speed preview from settings", async () => {
    const output = createFixtureAudioOutputAdapter();
    const player = new GhostSpeedAudioPlayer(output);
    const user = userEvent.setup();
    render(<OverlayApp services={{ ...(await services()), ghostAudio: player }} />);
    await screen.findByRole("heading", { name: "Candidates" });
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "Preview footsteps" }));
    await waitFor(() => expect(output.playCount).toBe(1));
    await user.click(screen.getByRole("button", { name: "Stop footsteps" }));
    await waitFor(() => expect(output.stopCount).toBe(1));
  });
});
