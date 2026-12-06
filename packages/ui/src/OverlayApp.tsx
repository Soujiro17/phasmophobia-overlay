import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type BpmAudioSession,
  type AudioSessionSnapshot,
  GhostSpeedAudioPlayer,
  createWebAudioOutputAdapter,
} from "@phasmo/bpm";
import {
  type CandidateEngine,
  type CandidateObservation,
  type CandidateEngineState,
  type CandidateResult,
} from "@phasmo/candidate-engine";
import {
  cycleEvidenceState,
  panelIds,
  type LayoutDocumentV2,
  type LayoutReadResult,
  type MonitorContext,
  type OverlayMode,
  type PanelId,
  type HotkeyAction,
  type Evidence,
  type Ghost,
  type Map as DomainMap,
  type Locale,
  type BpmMeasurement,
} from "@phasmo/domain";
import {
  slugify,
  type PhasmoDataProvider,
  type RawGhostRecord,
  type RawGhostTest,
  type RawGhostWikiItem,
  type RawMapRecord,
  type MapsJsonDataProvider,
  type WikiEntry,
  type WikiJsonDataProvider,
} from "@phasmo/data";
import {
  type TimerEngine,
  type TimerEngineSnapshot,
  type TimerKind,
  type TimerSnapshot,
} from "@phasmo/timers";
import {
  createTranslator,
  formatDecimal,
  getEvidenceDisplayModel,
  getEvidenceStateLabel,
  getGhostDisplayModel,
  getLocaleDirection,
  getOverlayDisplayCopy,
} from "@phasmo/i18n";
import { SettingsStore, type AccessibilitySettings, type SettingsDocument } from "@phasmo/settings";
import { footstepAudioUrl, iconAssets } from "./assets.ts";
import { DEFAULT_FOOTSTEP_PREVIEW_DURATION_MS, FootstepLoopPlayer } from "./footstep-audio.ts";
import { resolveGhostAsset } from "./ghost-assets.ts";
import { resolveMapAsset } from "./map-assets.ts";
import { TimerCompletionSoundPlayer } from "./timer-audio.ts";
import {
  buildWikiArticles,
  relatedWikiArticles,
  renderWikiMarkup,
  searchWikiArticles,
  type WikiArticle,
} from "./wiki-content.tsx";

const evidenceGlyphs: Readonly<Record<string, string>> = {
  "emf-level-5": "⚡",
  "spirit-box": "▣",
  "ghost-writing": "✎",
  "freezing-temperatures": "❄",
  ultraviolet: "UV",
  "ghost-orbs": "◌",
  "dots-projector": "✦",
};

function getEvidenceGlyph(id: string): string {
  return evidenceGlyphs[id] ?? "◆";
}

const panelResizeModes: Readonly<Record<PanelId, "vertical" | "both">> = {
  evidence: "both",
  "timer-hunt": "vertical",
  "timer-incense": "vertical",
  "timer-cooldown": "vertical",
  bpm: "both",
  controls: "both",
  maps: "both",
};

function panelSupportsBothAxisResize(id: PanelId): boolean {
  return panelResizeModes[id] === "both";
}

export interface OverlayWindowPort {
  setAlwaysOnTop?(value: boolean): Promise<void>;
  setInteractive?(interactive: boolean): Promise<void>;
  startDragging?(): Promise<void>;
  setOpacity?(opacity: number): Promise<void>;
  resetPosition?(): Promise<void>;
  setMode?(mode: OverlayMode): Promise<void>;
  initialize?(document: LayoutDocumentV2): Promise<void>;
  setPanelVisible?(id: PanelId, visible: boolean): Promise<void>;
  setPanelCollapsed?(id: PanelId, collapsed: boolean): Promise<void>;
  setPanelBounds?(
    id: PanelId,
    bounds: LayoutDocumentV2["panels"][PanelId]["bounds"],
  ): Promise<void>;
  resizePanelVertically?(
    id: PanelId,
    height: number,
  ): Promise<LayoutDocumentV2["panels"][PanelId]["bounds"]>;
  resizePanel?(
    id: PanelId,
    width: number,
    height: number,
  ): Promise<LayoutDocumentV2["panels"][PanelId]["bounds"]>;
  focusPanel?(id: PanelId): Promise<boolean>;
  startPanelDragging?(id: PanelId): Promise<boolean>;
  rescueInteraction?(): Promise<PanelId | null>;
  getRecoveryState?(): Readonly<{ mode: OverlayMode; error: Error | null }>;
  getLayout?(): LayoutDocumentV2 | null;
  loadLayout?(monitor: MonitorContext): Promise<LayoutReadResult>;
  persistLayout?(document: LayoutDocumentV2): Promise<void>;
  resetLayout?(monitor: MonitorContext): Promise<LayoutDocumentV2>;
  getMonitors?(): Promise<readonly MonitorContext[]>;
  applyState?(state: OverlayPanelState): void;
  subscribeState?(handler: (state: OverlayPanelState) => void): Promise<() => void>;
}

export type OverlayPanelState = Readonly<{
  mode: OverlayMode;
  layout: LayoutDocumentV2 | null;
  panels: Readonly<
    Record<
      PanelId,
      Readonly<{
        bounds: LayoutDocumentV2["panels"][PanelId]["bounds"];
        visible: boolean;
        collapsed: boolean;
        alwaysOnTop: boolean;
      }>
    >
  >;
}>;

export type InteractionRescueSubscription = (handler: () => void) => Promise<() => void>;
export type AltInteractionSubscription = (
  handler: (pressed: boolean) => void,
) => Promise<() => void>;
export type InteractionRescueStatusCheck = () => Promise<void>;
export type RuntimeShortcutSubscription = (
  handler: (action: HotkeyAction) => void,
) => Promise<() => void>;

export interface LayoutPosition {
  x: number;
  y: number;
}

export interface LayoutPersistence {
  read(): Promise<LayoutPosition | null>;
  write(position: LayoutPosition): Promise<void>;
  clear(): Promise<void>;
}

export interface OverlayServices {
  provider: PhasmoDataProvider;
  candidateEngine: CandidateEngine;
  timers: TimerEngine;
  bpm: BpmAudioSession;
  maps: MapsJsonDataProvider;
  wiki: WikiJsonDataProvider;
  windowPort?: OverlayWindowPort;
  interactionRescue?: InteractionRescueSubscription;
  altInteraction?: AltInteractionSubscription;
  interactionRescueStatus?: InteractionRescueStatusCheck;
  runtimeShortcut?: RuntimeShortcutSubscription;
  settingsChanged?: (document: SettingsDocument) => void;
  layout?: LayoutPersistence;
  settings?: SettingsStore;
  /** Optional injectable player; production falls back to synthesized Web Audio. */
  ghostAudio?: GhostSpeedAudioPlayer;
  footstepLoop?: Pick<FootstepLoopPlayer, "play" | "stop">;
  /** Injectable render scheduler; production uses one interval and tests use fake clocks. */
  timerRenderClock?: TimerRenderClock;
}

export interface TimerRenderClock {
  setInterval(handler: () => void, delayMs: number): unknown;
  clearInterval(handle: unknown): void;
}

const systemTimerRenderClock: TimerRenderClock = {
  setInterval: (handler, delayMs) => globalThis.setInterval(handler, delayMs),
  clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
};

type CatalogState =
  | { status: "loading" }
  | {
      status: "ready";
      evidences: Evidence[];
      ghosts: Ghost[];
      rawGhosts: RawGhostRecord[];
      maps: RawMapRecord[];
      wiki: WikiEntry[];
    }
  | { status: "error"; message: string };

type ViewMode = "full" | "compact" | "panels";

/**
 * Escape is a local transient-state affordance.  It must not be used as a
 * second mode controller because every distributed panel renderer receives
 * its mode from the native state snapshot contract.
 */
export type EscapeAction =
  | "ignore"
  | "cancel-drag"
  | "dismiss-panel-error"
  | "clear-selection"
  | "collapse-details"
  | "clear-search";

export function resolveEscapeAction({
  mode,
  dragActive,
  panelErrorVisible,
  selectedGhost,
  expandedCount,
  searchActive,
}: {
  mode: OverlayMode;
  dragActive: boolean;
  panelErrorVisible: boolean;
  selectedGhost: boolean;
  expandedCount: number;
  searchActive: boolean;
}): EscapeAction {
  if (mode === "gameplay") return "ignore";
  if (dragActive) return "cancel-drag";
  if (panelErrorVisible) return "dismiss-panel-error";
  if (selectedGhost) return "clear-selection";
  if (expandedCount > 0) return "collapse-details";
  if (searchActive) return "clear-search";
  return "ignore";
}
type Panel = "journal" | "hud" | "maps" | "settings";

const distributedMonitor: MonitorContext = {
  id: "renderer-default-monitor",
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  dpi: 96,
};

async function resolvePrimaryMonitor(
  windowPort: OverlayWindowPort | undefined,
): Promise<MonitorContext> {
  const monitors = await windowPort?.getMonitors?.();
  if (monitors?.length) return monitors[0]!;
  return distributedMonitor;
}

type DistributedPanelState = Readonly<{ visible: boolean; collapsed: boolean }>;
type DistributedPanelStates = Readonly<Record<PanelId, DistributedPanelState>>;
const distributedPanelDefaults: DistributedPanelStates = {
  evidence: { visible: true, collapsed: false },
  "timer-hunt": { visible: true, collapsed: false },
  "timer-incense": { visible: true, collapsed: false },
  "timer-cooldown": { visible: true, collapsed: false },
  bpm: { visible: true, collapsed: false },
  controls: { visible: true, collapsed: false },
  maps: { visible: true, collapsed: false },
};

const panelHideShortcutActions: Readonly<Record<PanelId, HotkeyAction>> = {
  evidence: "hide-evidence",
  "timer-hunt": "hide-timer-hunt",
  "timer-incense": "hide-timer-incense",
  "timer-cooldown": "hide-timer-cooldown",
  bpm: "hide-bpm",
  controls: "hide-controls",
  maps: "hide-maps",
};

const timerPanelDefinitions = [
  { id: "timer-hunt", kind: "hunt" },
  { id: "timer-incense", kind: "incense" },
  { id: "timer-cooldown", kind: "cooldown" },
] as const satisfies ReadonlyArray<{ id: PanelId; kind: TimerKind }>;

const DEFAULT_POSITION: LayoutPosition = { x: 0, y: 0 };
// The first UI release is Spanish-only. Keep the locale seam so multilingual
// support can be restored without changing the data or rendering contracts.
const UI_LOCALE: Locale = "es";
const STORAGE_KEY = "phasmo-overlay.layout.v1";

/** Keep pointer-derived dimensions valid before they cross the native boundary. */
const normalizeResizeDimension = (value: number): number =>
  Number.isFinite(value) ? Math.max(1, Math.round(value)) : 1;
const localLayout: LayoutPersistence = {
  async read() {
    try {
      const value = globalThis.localStorage?.getItem(STORAGE_KEY);
      if (!value) return null;
      const parsed: unknown = JSON.parse(value);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        typeof (parsed as { x?: unknown }).x !== "number" ||
        typeof (parsed as { y?: unknown }).y !== "number"
      )
        return null;
      return { x: (parsed as { x: number }).x, y: (parsed as { y: number }).y };
    } catch {
      return null;
    }
  },
  async write(position) {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(position));
  },
  async clear() {
    globalThis.localStorage?.removeItem(STORAGE_KEY);
  },
};

const text = (value: { en: string; es: string }, locale: Locale): string => value[locale];
const searchValue = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const formatDuration = (milliseconds: number): string => {
  const seconds = Math.ceil(Math.max(0, milliseconds) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
const observationLabel: Record<CandidateObservation["kind"], string> = {
  speed: "Velocidad",
  "hunt-sanity": "Cordura de cacería",
  los: "Aceleración en LDV",
  "no-los": "Sin aceleración en LDV",
  behavior: "Comportamiento",
  "confirmation-test": "Prueba de confirmación",
  "elimination-test": "Prueba de eliminación",
};

type ZeroEvidenceTestOption = {
  id: string;
  kind: "confirmation-test" | "elimination-test";
  category: string;
  description: string;
  ghosts: string[];
};

const zeroEvidenceTestLabel = (option: ZeroEvidenceTestOption): string =>
  `${option.category}: ${option.description} — ${option.ghosts.join(", ")}`;

const plainObservationText = (value: string): string =>
  value
    .replace(/<[^>]*>/gu, " ")
    .replace(/&nbsp;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/\s+/gu, " ")
    .trim();

function buildZeroEvidenceTestOptions(
  ghosts: readonly Ghost[],
  locale: Locale,
): ZeroEvidenceTestOption[] {
  const options = new Map<string, ZeroEvidenceTestOption>();
  for (const ghost of ghosts) {
    const ghostName = text(ghost.name, locale);
    const groups: ReadonlyArray<
      readonly [
        ZeroEvidenceTestOption["kind"],
        string,
        readonly { id: string; description: { en: string; es: string } }[],
      ]
    > = [
      ["confirmation-test", "Prueba de confirmación", ghost.confirmationTests],
      ["elimination-test", "Prueba de eliminación", ghost.eliminationTests],
    ];
    for (const [kind, category, tests] of groups) {
      for (const test of tests) {
        const description = plainObservationText(text(test.description, locale));
        if (!description) continue;
        const current = options.get(test.id);
        if (current) {
          if (!current.ghosts.includes(ghostName)) current.ghosts.push(ghostName);
        } else {
          options.set(test.id, { id: test.id, kind, category, description, ghosts: [ghostName] });
        }
      }
    }
  }
  return [...options.values()].sort((left, right) =>
    `${left.category} ${left.description}`.localeCompare(
      `${right.category} ${right.description}`,
      locale,
      { sensitivity: "base" },
    ),
  );
}

function useTimerState(
  engine: TimerEngine,
  renderClock: TimerRenderClock = systemTimerRenderClock,
): TimerEngineSnapshot {
  const [state, setState] = useState(() => engine.getState());
  useEffect(() => {
    setState(engine.getState());
    const unsubscribe = engine.subscribe(setState);
    const interval = renderClock.setInterval(() => setState(engine.tick()), 100);
    return () => {
      renderClock.clearInterval(interval);
      unsubscribe();
    };
  }, [engine, renderClock]);
  return state;
}

function useBpmState(session: BpmAudioSession): AudioSessionSnapshot {
  const [state, setState] = useState(() => session.snapshot);
  useEffect(() => {
    const unsubscribe = session.subscribe(setState);
    return () => {
      unsubscribe();
    };
  }, [session]);
  return state;
}

const BPM_CHART_WIDTH = 420;
const BPM_CHART_HEIGHT = 150;
const BPM_CHART_PADDING = { top: 12, right: 12, bottom: 18, left: 34 };

function BpmLineChart({
  measurement,
  locale: _locale,
}: {
  measurement: BpmMeasurement;
  locale: Locale;
}) {
  const plot = useMemo(() => {
    const values: number[] = [];
    for (let index = 1; index < measurement.timestamps.length; index += 1) {
      const interval = measurement.timestamps[index]! - measurement.timestamps[index - 1]!;
      if (interval > 0 && Number.isFinite(interval)) {
        const bpm = 60_000 / interval;
        if (Number.isFinite(bpm) && bpm >= 0) values.push(bpm);
      }
    }

    if (values.length === 0)
      return { values, points: "", coordinates: [] as Array<[number, number]>, min: 0, max: 0 };

    const minValue = Math.min(...values);
    const maxValue = Math.max(...values);
    const valueRange = Math.max(10, maxValue - minValue);
    const min = Math.max(0, minValue - valueRange * 0.15);
    const max = maxValue + valueRange * 0.15;
    const plotWidth = BPM_CHART_WIDTH - BPM_CHART_PADDING.left - BPM_CHART_PADDING.right;
    const plotHeight = BPM_CHART_HEIGHT - BPM_CHART_PADDING.top - BPM_CHART_PADDING.bottom;
    const coordinates = values.map((value, index) => {
      const x =
        BPM_CHART_PADDING.left +
        (values.length === 1 ? plotWidth / 2 : (index / (values.length - 1)) * plotWidth);
      const y = BPM_CHART_PADDING.top + ((max - value) / (max - min)) * plotHeight;
      return [x, y] as [number, number];
    });

    return {
      values,
      points: coordinates.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" "),
      coordinates,
      min,
      max,
    };
  }, [measurement.timestamps]);

  const chartLabel = "Variación de BPM";
  const plotHeight = BPM_CHART_HEIGHT - BPM_CHART_PADDING.top - BPM_CHART_PADDING.bottom;
  const plotWidth = BPM_CHART_WIDTH - BPM_CHART_PADDING.left - BPM_CHART_PADDING.right;

  return (
    <figure className="bpm-chart" aria-label={chartLabel}>
      <svg viewBox={`0 0 ${BPM_CHART_WIDTH} ${BPM_CHART_HEIGHT}`} role="img">
        <title>{chartLabel}</title>
        {[0, 0.5, 1].map((ratio) => {
          const y = BPM_CHART_PADDING.top + ratio * plotHeight;
          return (
            <line
              key={ratio}
              className="bpm-chart-grid"
              x1={BPM_CHART_PADDING.left}
              x2={BPM_CHART_PADDING.left + plotWidth}
              y1={y}
              y2={y}
            />
          );
        })}
        <line
          className="bpm-chart-axis"
          x1={BPM_CHART_PADDING.left}
          x2={BPM_CHART_PADDING.left}
          y1={BPM_CHART_PADDING.top}
          y2={BPM_CHART_PADDING.top + plotHeight}
        />
        <line
          className="bpm-chart-axis"
          x1={BPM_CHART_PADDING.left}
          x2={BPM_CHART_PADDING.left + plotWidth}
          y1={BPM_CHART_PADDING.top + plotHeight}
          y2={BPM_CHART_PADDING.top + plotHeight}
        />
        {plot.points ? <polyline className="bpm-chart-line" points={plot.points} /> : null}
        {plot.coordinates.map(([x, y], index) => (
          <circle key={`${x}-${y}-${index}`} className="bpm-chart-point" cx={x} cy={y} r="3" />
        ))}
      </svg>
    </figure>
  );
}

function TimerCard({
  kind,
  locale,
  timer,
  onToggle,
  onStop,
  onReset,
}: {
  kind: TimerKind;
  locale: Locale;
  timer: TimerSnapshot | undefined;
  onToggle: () => void;
  onStop: () => void;
  onReset: () => void;
}) {
  const t = createTranslator(locale);
  const title = t(`timer.${kind}` as "timer.hunt" | "timer.incense" | "timer.cooldown");
  const status = timer?.status ?? "idle";
  const statusLabel = t(`timer.status.${status}` as "timer.status.idle");
  const toggleLabel =
    status === "running" ? t("timer.pause") : status === "paused" ? t("timer.resume") : t("timer.start");
  return (
    <article className={`timer-card timer-${kind}`} aria-label={title}>
      <div className="timer-card__heading">
        <h3>{title}</h3>
        <span className="timer-status">{statusLabel}</span>
      </div>
      <strong className="timer-value">{formatDuration(timer?.remainingMs ?? 0)}</strong>
      <small className="timer-elapsed">
        {t("timer.elapsed", { value: formatDuration(timer?.elapsedMs ?? 0) })}
      </small>
      <div className="timer-card__actions">
        <button
          type="button"
          aria-label={`${toggleLabel} ${title}`}
          onClick={onToggle}
        >
          {toggleLabel}
        </button>
        <button
          type="button"
          aria-label={`${t("timer.stop")} ${title}`}
          onClick={onStop}
          disabled={!timer || timer.status === "idle"}
        >
          {t("timer.stop")}
        </button>
        <button
          type="button"
          aria-label={`${t("app.reset")} ${title}`}
          onClick={onReset}
          disabled={!timer || timer.status === "idle"}
        >
          {t("app.reset")}
        </button>
      </div>
    </article>
  );
}

function HudPanel({
  candidateCount,
  selectedEvidence,
  locale,
  investigation,
  timerState,
  bpmState,
  onTimerToggle,
  onTimerStop,
  onTimerReset,
  onToggleInteractive,
  interactive,
  onBpmStart,
  onBpmTap,
  onBpmStop,
  position,
  opacity,
  scale,
  onOpacityChange,
  onScaleChange,
  onDragStart,
}: {
  candidateCount: number;
  selectedEvidence: string[];
  locale: Locale;
  investigation?: React.ReactNode;
  timerState: TimerEngineSnapshot;
  bpmState: AudioSessionSnapshot;
  onTimerToggle: (kind: TimerKind) => void;
  onTimerStop: (kind: TimerKind) => void;
  onTimerReset: (kind: TimerKind) => void;
  onToggleInteractive: () => void;
  interactive: boolean;
  onBpmStart: () => void;
  onBpmTap: () => void;
  onBpmStop: () => void;
  position: LayoutPosition;
  opacity: number;
  scale: number;
  onOpacityChange: (value: number) => void;
  onScaleChange: (value: number) => void;
  onDragStart: (event: React.PointerEvent<HTMLElement>) => void;
}) {
  const timers = new Map(timerState.timers.map((timer) => [timer.kind, timer]));
  return (
    <section
      className="hud-panel"
      aria-label="HUD compacto"
      style={{ transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`, opacity }}
    >
      <header className="hud-panel__header">
        <div>
          <p className="eyebrow">Investigación en vivo</p>
          <h2>HUD compacto</h2>
        </div>
        <div className="hud-panel__actions">
          <span className="escape-hint">Alt: mostrar/ocultar interacción</span>
          <button type="button" onClick={onToggleInteractive}>
            {interactive ? "Modo superposición" : "Modo edición"}
          </button>
        </div>
      </header>
      <button
        type="button"
        className="drag-handle"
        aria-label="Mover ventana de la superposición"
        onPointerDown={onDragStart}
      >
        <span aria-hidden="true">⋮⋮</span> Arrastrar para mover
      </button>
      <div className="hud-metrics" aria-label="Resumen de investigación">
        <div>
          <span>Candidatos</span>
          <strong className="hud-metric-value" aria-live="polite">
            {candidateCount}
          </strong>
        </div>
        <div>
          <span>Evidencias</span>
          <strong className="hud-metric-value">{selectedEvidence.length || "—"}</strong>
        </div>
        <div>
          <span>BPM</span>
          <strong className="hud-metric-value">
            {bpmState.measurement.bpm === null
              ? "—"
              : formatDecimal(bpmState.measurement.bpm, locale)}
          </strong>
        </div>
        <div>
          <span>m/s</span>
          <strong className="hud-metric-value">
            {bpmState.measurement.metersPerSecond === null
              ? "—"
              : formatDecimal(bpmState.measurement.metersPerSecond, locale)}
          </strong>
        </div>
      </div>
      <div className="hud-evidence" aria-label="Evidencias seleccionadas">
        {selectedEvidence.length ? (
          selectedEvidence.map((value) => <span key={value}>{value}</span>)
        ) : (
          <span>Sin evidencias seleccionadas</span>
        )}
      </div>
      <div className="timer-grid">
        <TimerCard
          kind="hunt"
          locale={locale}
          timer={timers.get("hunt")}
          onToggle={() => onTimerToggle("hunt")}
          onStop={() => onTimerStop("hunt")}
          onReset={() => onTimerReset("hunt")}
        />
        <TimerCard
          kind="incense"
          locale={locale}
          timer={timers.get("incense")}
          onToggle={() => onTimerToggle("incense")}
          onStop={() => onTimerStop("incense")}
          onReset={() => onTimerReset("incense")}
        />
        <TimerCard
          kind="cooldown"
          locale={locale}
          timer={timers.get("cooldown")}
          onToggle={() => onTimerToggle("cooldown")}
          onStop={() => onTimerStop("cooldown")}
          onReset={() => onTimerReset("cooldown")}
        />
      </div>
      <div className="hud-controls">
        <button type="button" onClick={onBpmStart} disabled={bpmState.state === "running"}>
          Iniciar BPM
        </button>
        <button type="button" onClick={onBpmTap} disabled={bpmState.state !== "running"}>
          Marcar BPM
        </button>
        <button type="button" onClick={onBpmStop} disabled={bpmState.state !== "running"}>
          Detener BPM
        </button>
      </div>
      <details className="panel-adjustments">
        <summary>Visualización del panel</summary>
        <label>
          Opacidad{" "}
          <input
            type="range"
            min="0.5"
            max="1"
            step="0.05"
            value={opacity}
            onChange={(event) => onOpacityChange(Number(event.target.value))}
          />
        </label>
        <label>
          Escala{" "}
          <input
            type="range"
            min="0.8"
            max="1.5"
            step="0.05"
            value={scale}
            onChange={(event) => onScaleChange(Number(event.target.value))}
          />
        </label>
      </details>
      {investigation}
    </section>
  );
}

function CompactInvestigationPane({
  evidences,
  ghosts,
  rawGhosts,
  candidateState,
  candidateResults,
  candidateCount,
  locale,
  search,
  expanded,
  selectedGhostId,
  wikiArticles,
  onOpenWiki,
  onSearch,
  onClearFilters,
  onCycle,
  onPreviewFootsteps,
  onSelect,
  onToggleZeroEvidence,
  zeroEvidencePanel,
  showInfo = true,
}: {
  evidences: Evidence[];
  ghosts: Ghost[];
  rawGhosts?: RawGhostRecord[];
  candidateState: CandidateEngineState;
  candidateResults: CandidateResult[];
  candidateCount: number;
  locale: Locale;
  search: string;
  expanded: Set<string>;
  selectedGhostId: string | null;
  wikiArticles: readonly WikiArticle[];
  onOpenWiki: (key: string) => void;
  onSearch: (value: string) => void;
  onClearFilters?: () => void;
  onCycle: (id: string) => void;
  onPreviewFootsteps: (ghost: Ghost) => void;
  onSelect: (ghostId: string) => void;
  onToggleZeroEvidence?: () => void;
  zeroEvidencePanel?: React.ReactNode;
  showInfo?: boolean;
}) {
  const ghostsById = useMemo(() => new Map(ghosts.map((ghost) => [ghost.id, ghost])), [ghosts]);
  const rawGhostsById = useMemo(
    () => new Map((rawGhosts ?? []).map((ghost) => [slugify(ghost.ghost), ghost])),
    [rawGhosts],
  );
  const evidenceById = useMemo(
    () => new Map(evidences.map((evidence) => [evidence.id, evidence])),
    [evidences],
  );
  const t = createTranslator(locale);
  return (
    <section className="compact-investigation">
      <div
        className={`compact-investigation-layout ${zeroEvidencePanel ? "zero-evidence-active" : ""}`}
      >
        <aside className="compact-investigation-filters">
          <label className="compact-search">
            {t("journal.search")}
            <input
              type="search"
              aria-label="Buscar fantasmas"
              placeholder={t("journal.searchPlaceholder")}
              value={search}
              onChange={(event) => onSearch(event.target.value)}
            />
          </label>
          {onClearFilters ? (
            <button type="button" className="filter-clear-button" onClick={onClearFilters}>
              Limpiar filtros
            </button>
          ) : null}
          <EvidencePanel
            evidences={evidences}
            state={candidateState}
            onCycle={onCycle}
            locale={locale}
            wikiArticles={wikiArticles}
            onOpenWiki={onOpenWiki}
          />
          {onToggleZeroEvidence ? (
            <button
              type="button"
              className={`zero-toggle ${candidateState.difficulty.zeroEvidence ? "active" : ""}`}
              aria-pressed={candidateState.difficulty.zeroEvidence}
              onClick={onToggleZeroEvidence}
            >
              {candidateState.difficulty.zeroEvidence ? t("zero.exit") : t("zero.enter")}
            </button>
          ) : null}
        </aside>
        <section className="compact-candidates" aria-label="Candidatos">
          <div className="section-heading">
            <div>
              <p className="eyebrow">{t("maps.localOnly")}</p>
            </div>
            <strong className="candidate-count" aria-live="polite">
              {candidateCount} restantes
            </strong>
          </div>
          {zeroEvidencePanel}
          <div className="ghost-list">
            {candidateResults.length ? (
              candidateResults.map((result) => (
                <GhostCard
                  key={result.ghostId}
                  result={result}
                  localizedGhost={ghostsById.get(result.ghostId)}
                  sourceGhost={rawGhostsById.get(result.ghostId)}
                  evidenceById={evidenceById}
                  expanded={expanded.has(result.ghostId)}
                  selected={selectedGhostId === result.ghostId}
                  showInfo={showInfo}
                  locale={locale}
                  wikiArticles={wikiArticles}
                  onOpenWiki={onOpenWiki}
                  onPreviewFootsteps={onPreviewFootsteps}
                  onSelect={onSelect}
                />
              ))
            ) : (
              <div className="empty-state">
                <h3 aria-label="Sin candidatos">{t("common.noCandidates")}</h3>
                <p>{t("evidence.help")}</p>
              </div>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}

function EvidencePanel({
  evidences,
  state,
  onCycle,
  locale,
  wikiArticles,
  onOpenWiki,
}: {
  evidences: Evidence[];
  state: CandidateEngineState;
  onCycle: (id: string) => void;
  locale: Locale;
  wikiArticles: readonly WikiArticle[];
  onOpenWiki: (key: string) => void;
}) {
  const t = createTranslator(locale);
  const evidenceGuides = useMemo(
    () =>
      relatedWikiArticles(
        wikiArticles,
        evidences.map(
          (evidence) => `${evidence.id} ${getEvidenceDisplayModel(evidence, locale).label}`,
        ),
        ["emf", "spirit_box", "evidence", "ghost"],
      ),
    [evidences, locale, wikiArticles],
  );
  return (
    <section className="evidence-panel" aria-labelledby="evidence-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">{t("evidence.eyebrow")}</p>
          <h2 id="evidence-title">{t("evidence.title")}</h2>
        </div>
        <span className="counter">
          {Object.values(state.evidence).filter((value) => value === "confirmed").length}{" "}
          {t("evidence.confirmed")}
        </span>
      </div>
      <p className="section-help">{t("evidence.help")}</p>
      <div className="evidence-list">
        {evidences.map((evidence) => {
          const current = state.evidence[evidence.id] ?? "unknown";
          const display = getEvidenceDisplayModel(evidence, locale);
          const stateText = getEvidenceStateLabel(current, locale);
          return (
            <button
              key={evidence.id}
              type="button"
              className={`evidence-button evidence-${current}`}
              aria-pressed={current === "confirmed"}
              aria-label={`${display.label}: ${stateText}`}
              onClick={() => onCycle(evidence.id)}
            >
              <span
                className="evidence-icon"
                role="img"
                aria-label={`${display.label} (${display.kindLabel})`}
                data-icon-asset={display.iconAssetId}
                data-icon-fallback={display.iconFallback ? "true" : "false"}
              >
                {iconAssets[evidence.id] ? (
                  <img src={iconAssets[evidence.id]} alt="" loading="lazy" />
                ) : null}
                <span className="evidence-state-glyph">
                  {current === "confirmed" ? "✓" : current === "rejected" ? "×" : "?"}
                </span>
              </span>
              <span>
                <strong>{display.label}</strong>
                <small>
                  {stateText} · {display.kindLabel}
                </small>
              </span>
            </button>
          );
        })}
      </div>
      <WikiGuideLinks
        title="Guías de evidencias"
        articles={evidenceGuides}
        total={wikiArticles.length}
        onOpenWiki={onOpenWiki}
        onOpenAll={() => onOpenWiki("__all__")}
      />
    </section>
  );
}

const GhostCard = memo(
  function GhostCard({
    result,
    localizedGhost,
    sourceGhost,
    evidenceById,
    expanded,
    selected,
    locale,
    wikiArticles,
    onOpenWiki,
    onPreviewFootsteps,
    onSelect,
    showInfo = false,
  }: {
    result: CandidateResult;
    localizedGhost: Ghost | undefined;
    sourceGhost: RawGhostRecord | undefined;
    evidenceById: ReadonlyMap<string, Evidence>;
    expanded: boolean;
    selected: boolean;
    locale: Locale;
    wikiArticles: readonly WikiArticle[];
    onOpenWiki: (key: string) => void;
    onPreviewFootsteps: (ghost: Ghost) => void;
    onSelect: (ghostId: string) => void;
    showInfo?: boolean;
  }) {
    const ghost = localizedGhost ?? result.ghost;
    const infoVisible = showInfo || expanded;
    const display = getGhostDisplayModel(ghost, locale);
    const t = createTranslator(locale);
    const ghostGuides = useMemo(
      () =>
        relatedWikiArticles(
          wikiArticles,
          [display.label, ghost.id, sourceGhost?.ghost ?? ""],
          ["ghost_speed", "hunt_duration", "los", "flickering", "interaction"],
          5,
        ),
      [display.label, ghost.id, sourceGhost?.ghost, wikiArticles],
    );
    return (
      <article
        className={`ghost-card ghost-${result.status} ${selected ? "ghost-selected" : ""} ${infoVisible ? "ghost-info-visible" : ""}`}
        aria-label={`${display.label} ghost card`}
      >
        <div className="ghost-card__summary">
          <header className="ghost-card__header">
            <div>
              <h3>{display.label}</h3>
            </div>
            <div className="ghost-card__actions">
              <button
                type="button"
                aria-pressed={selected}
                aria-label={`${selected ? "Deseleccionar" : "Seleccionar"} ${display.label}`}
                onClick={() => onSelect(result.ghostId)}
              >
                {selected ? "Deseleccionar" : "Seleccionar"}
              </button>
            </div>
          </header>
          <section className="ghost-section ghost-evidence" aria-label={t("evidence.title")}>
            <h4 className="ghost-summary-label">Evidencias</h4>
            <div className="ghost-evidence-list">
              {ghost.evidenceIds.map((id) => (
                <span
                  key={id}
                  className="tag ghost-evidence-tag"
                  title={
                    evidenceById.has(id)
                      ? getEvidenceDisplayModel(evidenceById.get(id)!, locale).label
                      : id
                  }
                >
                  <span className="ghost-evidence-icon" aria-hidden="true">
                    {iconAssets[id] ? (
                      <img src={iconAssets[id]} alt="" loading="lazy" />
                    ) : (
                      getEvidenceGlyph(id)
                    )}
                  </span>
                  <span>
                    {evidenceById.has(id)
                      ? getEvidenceDisplayModel(evidenceById.get(id)!, locale).label
                      : id}
                  </span>
                </span>
              ))}
            </div>
          </section>
          <div className="ghost-summary-divider" aria-hidden="true" />
          <div className="ghost-card__bottom-row">
            <section
              className="ghost-speed-tools ghost-speed-tools--summary"
              aria-label="Variantes de velocidad"
            >
              <h4 className="ghost-summary-label">Velocidad</h4>
              <div className="ghost-speed-summary-row">
                <img className="fact-icon" src={iconAssets.footsteps} alt="" />
                <div className="speed-variant-list">
                  {[
                    { label: "mínima", value: ghost.speed.min },
                    { label: "base", value: ghost.speed.base },
                    { label: "máxima", value: ghost.speed.max },
                    ...(ghost.speed.alternate ?? []).map((value) => ({
                      label: "alternativa",
                      value,
                    })),
                  ]
                    .filter(
                      (item, index, values) =>
                        values.findIndex((candidate) => candidate.value === item.value) === index,
                    )
                    .map((item) => (
                      <button
                        key={`${item.label}-${item.value}`}
                        type="button"
                        className="ghost-footstep-button"
                        title={`${item.value.toFixed(2)} m/s`}
                        aria-label={
                          item.value === ghost.speed.base
                            ? t("audio.previewGhost", { ghost: display.label })
                            : undefined
                        }
                        onClick={() =>
                          onPreviewFootsteps({
                            ...ghost,
                            speed: { ...ghost.speed, base: item.value },
                          })
                        }
                      >
                        <img
                          className="audio-icon"
                          src={iconAssets.audio}
                          alt=""
                          aria-hidden="true"
                          loading="lazy"
                        />
                        {item.value.toFixed(2)} m/s
                      </button>
                    ))}
                </div>
              </div>
            </section>
            <section className="ghost-section ghost-sanity" aria-label={t("common.huntSanity")}>
              <h4 className="ghost-summary-label">Sanidad</h4>
              <div className="sanity-summary-row">
                <img className="fact-icon" src={iconAssets.sanity} alt="" />
                <p>
                  {ghost.huntSanity.min}–{ghost.huntSanity.max}%
                  {ghost.huntSanity.special
                    ? ` · especial ${ghost.huntSanity.special.min}–${ghost.huntSanity.special.max}%`
                    : ""}
                </p>
              </div>
            </section>
          </div>
        </div>
        {infoVisible ? (
          <div className="ghost-card__info" data-details-expanded={expanded ? "true" : "false"}>
            <div className="ghost-info-heading">
              <img
                className="ghost-info-heading__icon"
                src={iconAssets.ghost}
                alt=""
                aria-hidden="true"
              />
              <h4>Comportamiento</h4>
            </div>
            <div className="ghost-details">
              <dl className="facts-grid">
                <div>
                  <dt data-label={t("common.speed")} aria-label={t("common.speed")}>
                    <img className="fact-icon" src={iconAssets.footsteps} alt="" />
                    {expanded ? t("common.speed") : null}
                  </dt>
                  <dd>
                    {ghost.speed.base} m/s ({ghost.speed.min}–{ghost.speed.max})
                  </dd>
                </div>
                <div>
                  <dt data-label={t("common.huntSanity")} aria-label={t("common.huntSanity")}>
                    <img className="fact-icon" src={iconAssets.sanity} alt="" />
                    {expanded ? t("common.huntSanity") : null}
                  </dt>
                  <dd>
                    {ghost.huntSanity.min}–{ghost.huntSanity.max}%
                  </dd>
                </div>
                {ghost.huntSanity.special ? (
                  <div>
                    <dt>Umbral especial</dt>
                    <dd>
                      {ghost.huntSanity.special.min}–{ghost.huntSanity.special.max}%
                    </dd>
                  </div>
                ) : null}
                {ghost.speed.alternate?.length ? (
                  <div>
                    <dt>Velocidad alternativa</dt>
                    <dd>{ghost.speed.alternate.join(", ")} m/s</dd>
                  </div>
                ) : null}
                {ghost.speed.losAcceleration !== undefined ? (
                  <div>
                    <dt>
                      <img className="fact-icon" src={iconAssets.vision} alt="" />
                      Aceleración en LDV
                    </dt>
                    <dd>+{ghost.speed.losAcceleration} m/s</dd>
                  </div>
                ) : null}
              </dl>
              <section className="ghost-speed-tools" aria-label="Variantes de velocidad">
                <h4>Escuchar variantes de velocidad</h4>
                <div className="speed-variant-list">
                  {[
                    ghost.speed.min,
                    ghost.speed.base,
                    ghost.speed.max,
                    ...(ghost.speed.alternate ?? []),
                  ]
                    .filter((speed, index, values) => values.indexOf(speed) === index)
                    .map((speed) => (
                      <button
                        key={speed}
                        type="button"
                        className="ghost-footstep-button"
                        onClick={() =>
                          onPreviewFootsteps({ ...ghost, speed: { ...ghost.speed, base: speed } })
                        }
                      >
                        <img
                          className="audio-icon"
                          src={iconAssets.audio}
                          alt=""
                          aria-hidden="true"
                          loading="lazy"
                        />
                        {speed.toFixed(2)} m/s
                      </button>
                    ))}
                </div>
              </section>
              {sourceGhost ? (
                <RawGhostDetails sourceGhost={sourceGhost} />
              ) : (
                <>
                  <DetailList
                    title={t("common.abilities")}
                    headingVisible={expanded}
                    values={ghost.abilities.map((item) => text(item.description, locale))}
                  />
                  <DetailList
                    title={t("common.behaviors")}
                    headingVisible={expanded}
                    values={ghost.behaviors.map((item) => text(item.description, locale))}
                  />
                  <DetailList
                    title={t("common.tells")}
                    headingVisible={expanded}
                    values={ghost.tells.map((item) => text(item.description, locale))}
                  />
                  <DetailList
                    title={t("common.confirmationTests")}
                    headingVisible={expanded}
                    values={ghost.confirmationTests.map((item) => text(item.description, locale))}
                  />
                  <DetailList
                    title={t("common.eliminationTests")}
                    headingVisible={expanded}
                    values={ghost.eliminationTests.map((item) => text(item.description, locale))}
                  />
                  <DetailList
                    title={t("common.tips")}
                    headingVisible={expanded}
                    values={ghost.tips.map((item) => text(item, locale))}
                  />
                </>
              )}
              <WikiGuideLinks
                title="Guías relacionadas"
                articles={ghostGuides}
                onOpenWiki={onOpenWiki}
              />
            </div>
          </div>
        ) : null}
      </article>
    );
  },
  (previous, next) =>
    previous.result === next.result &&
    previous.localizedGhost === next.localizedGhost &&
    previous.sourceGhost === next.sourceGhost &&
    previous.evidenceById === next.evidenceById &&
    previous.expanded === next.expanded &&
    previous.selected === next.selected &&
    previous.locale === next.locale &&
    previous.wikiArticles === next.wikiArticles &&
    previous.onOpenWiki === next.onOpenWiki &&
    previous.showInfo === next.showInfo &&
    previous.onSelect === next.onSelect &&
    previous.onPreviewFootsteps === next.onPreviewFootsteps,
);

function DetailList({
  title,
  values,
  headingVisible = true,
}: {
  title: string;
  values: string[];
  headingVisible?: boolean;
}) {
  if (!values.length) return null;
  return (
    <section className="detail-list">
      <h4 data-label={title} aria-label={title}>
        {headingVisible ? title : null}
      </h4>
      <ul>
        {values.map((value, index) => (
          <li key={`${title}-${index}`}>{value}</li>
        ))}
      </ul>
    </section>
  );
}

const rawAudioPattern = /playSound\((['"])(.*?)\1\)/gi;
const rawMarkupPattern = /<br\s*\/?>|<img\b[^>]*>|<[^>]*>/gi;
const rawAudioMarkerPattern = /__PHASMO_AUDIO_(\d+)__/g;
const rawAudioTagPattern = /<span\b[^>]*(__PHASMO_AUDIO_(\d+)__)[^>]*>/gi;

function playLocalGhostAudio(localPath: string): void {
  const url = resolveGhostAsset(localPath);
  if (!url) return;
  const audio = new Audio(url);
  void audio.play().catch(() => undefined);
}

function appendRawText(
  nodes: React.ReactNode[],
  text: string,
  audioPaths: readonly string[],
  keyPrefix: string,
): void {
  let cursor = 0;
  for (const match of text.matchAll(rawAudioMarkerPattern)) {
    const index = match.index ?? cursor;
    const plainText = text.slice(cursor, index);
    if (plainText) nodes.push(plainText);
    const audioIndex = Number(match[1]);
    const localPath = audioPaths[audioIndex];
    if (localPath) {
      nodes.push(
        <button
          key={`${keyPrefix}-audio-${audioIndex}`}
          type="button"
          className="ghost-audio-button"
          aria-label="Reproducir sonido"
          onClick={() => playLocalGhostAudio(localPath)}
        >
          <img src={iconAssets.audio} alt="" aria-hidden="true" />
        </button>,
      );
    }
    cursor = index + match[0].length;
  }
  const remainder = text.slice(cursor);
  if (remainder) nodes.push(remainder);
}

function renderRawData(data: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const audioPaths: string[] = [];
  const markedData = data
    .replace(rawAudioPattern, (_match, _quote, localPath: string) => {
      const audioIndex = audioPaths.push(localPath) - 1;
      return `__PHASMO_AUDIO_${audioIndex}__`;
    })
    .replace(rawAudioTagPattern, (_match, marker: string) => marker);
  let cursor = 0;
  for (const match of markedData.matchAll(rawMarkupPattern)) {
    const index = match.index ?? cursor;
    appendRawText(nodes, markedData.slice(cursor, index), audioPaths, `text-${index}`);
    const token = match[0];
    if (/^<br/i.test(token)) {
      nodes.push(<br key={`break-${index}`} />);
    } else if (/^<img/i.test(token)) {
      const localPath = token.match(/\bsrc=['"]([^'"]+)['"]/i)?.[1];
      const url = localPath ? resolveGhostAsset(localPath) : undefined;
      if (url) nodes.push(<img key={`inline-image-${index}`} src={url} alt="" loading="lazy" />);
    }
    cursor = index + token.length;
  }
  appendRawText(nodes, markedData.slice(cursor), audioPaths, `text-${cursor}`);
  return nodes;
}

function RawData({ data }: { data: string }) {
  return <span className="raw-data">{renderRawData(data)}</span>;
}

function RawBadges({ item }: { item: RawGhostWikiItem | RawGhostTest }) {
  const badges: string[] = [];
  if ("is_0_evi" in item && item.is_0_evi !== undefined)
    badges.push(item.is_0_evi ? "0 evidencias" : "Evidencia");
  if ("include_on_card" in item && item.include_on_card !== undefined)
    badges.push(item.include_on_card ? "Tarjeta" : "Wiki");
  if ("definitive" in item && item.definitive !== undefined)
    badges.push(item.definitive ? "Definitiva" : "Indicativa");
  if (!badges.length) return null;
  return (
    <span className="raw-badges">
      {badges.map((badge) => (
        <small className="raw-badge" key={badge}>
          {badge}
        </small>
      ))}
    </span>
  );
}

function RawImageList({ image, label }: { image: RawGhostTest["image"]; label: string }) {
  const paths = image === undefined || image === null ? [] : Array.isArray(image) ? image : [image];
  if (!paths.length) return null;
  return (
    <div className="raw-image-list" aria-label={label}>
      {paths.map((localPath, index) => {
        const url = resolveGhostAsset(localPath);
        return url ? (
          <img
            key={`${localPath}-${index}`}
            src={url}
            alt={`${label} ${index + 1}`}
            loading="lazy"
          />
        ) : null;
      })}
    </div>
  );
}

function RawWikiSection({ title, items }: { title: string; items: readonly RawGhostWikiItem[] }) {
  return (
    <section className="raw-wiki-section">
      <h4>{title}</h4>
      {items.length ? (
        <ul>
          {items.map((item, index) => (
            <li key={`${title}-${index}`}>
              <RawBadges item={item} /> <RawData data={item.data} />
              {item.note ? <small className="raw-note">{item.note}</small> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="raw-empty">Sin entradas</p>
      )}
    </section>
  );
}

function RawTestSection({ title, items }: { title: string; items: readonly RawGhostTest[] }) {
  return (
    <section className="raw-wiki-section">
      <h4>{title}</h4>
      {items.length ? (
        <ol>
          {items.map((item, index) => (
            <li key={`${title}-${index}`}>
              <div className="raw-test-heading">
                <strong>{rawTestTypeLabel(item.type)}</strong>
                <RawBadges item={item} />
              </div>
              <RawData data={item.data} />
              <RawImageList image={item.image} label={`${title} imagen`} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="raw-empty">Sin entradas</p>
      )}
    </section>
  );
}

function rawTestTypeLabel(type: string): string {
  const labels: Readonly<Record<string, string>> = {
    Tell: "Señal",
    Behavior: "Comportamiento",
    Evidence: "Evidencia",
  };
  return labels[type] ?? type;
}

function RawGhostDetails({ sourceGhost }: { sourceGhost: RawGhostRecord }) {
  return (
    <div className="raw-ghost-details">
      <dl className="facts-grid raw-facts">
        <div>
          <dt>Velocidad original</dt>
          <dd>
            {sourceGhost.min_speed} / {sourceGhost.max_speed ?? "—"} /{" "}
            {sourceGhost.alt_speed ?? "—"} m/s
          </dd>
        </div>
        <div>
          <dt>Cordura de cacería original</dt>
          <dd>
            {sourceGhost.hunt_sanity} ({sourceGhost.hunt_sanity_low}–{sourceGhost.hunt_sanity_high})
          </dd>
        </div>
        <div>
          <dt>Línea de visión</dt>
          <dd>{String(sourceGhost.has_los)}</dd>
        </div>
        <div>
          <dt>Evidencia de Pesadilla</dt>
          <dd>
            {sourceGhost.nightmare_evidence === null
              ? "—"
              : Array.isArray(sourceGhost.nightmare_evidence)
                ? sourceGhost.nightmare_evidence.join(", ")
                : sourceGhost.nightmare_evidence}
          </dd>
        </div>
      </dl>
      <>
        <RawWikiSection title="Señales" items={sourceGhost.wiki.tells} />
        <RawWikiSection title="Comportamientos" items={sourceGhost.wiki.behaviors} />
        <RawWikiSection title="Habilidades" items={sourceGhost.wiki.abilities} />
        <RawWikiSection title="Cordura de cacería" items={sourceGhost.wiki.hunt_sanity} />
        <RawWikiSection title="Velocidad de cacería" items={sourceGhost.wiki.hunt_speed} />
        <RawWikiSection title="Detalles de evidencias" items={sourceGhost.wiki.evidence} />
        <RawTestSection
          title="Pruebas de confirmación"
          items={sourceGhost.wiki.confirmation_tests}
        />
        <RawTestSection title="Pruebas de eliminación" items={sourceGhost.wiki.elimination_tests} />
      </>
    </div>
  );
}

function WikiGuideLinks({
  title,
  articles,
  total,
  onOpenWiki,
  onOpenAll,
}: {
  title: string;
  articles: readonly WikiArticle[];
  total?: number;
  onOpenWiki: (key: string) => void;
  onOpenAll?: () => void;
}) {
  if (!articles.length && !onOpenAll) return null;
  return (
    <section className="wiki-guides" aria-label={title}>
      <h4>{title}</h4>
      {articles.length ? (
        <div className="wiki-guide-list">
          {articles.map((article) => (
            <button
              type="button"
              key={article.key}
              className="wiki-guide-button"
              onClick={() => onOpenWiki(article.key)}
            >
              {article.title}
            </button>
          ))}
        </div>
      ) : null}
      {onOpenAll ? (
        <button type="button" className="wiki-guide-all" onClick={onOpenAll}>
          Ver todas las guías{total ? ` (${total})` : ""}
        </button>
      ) : null}
    </section>
  );
}

function WikiGuideDialog({
  articles,
  selectedKey,
  onClose,
  onSelect,
}: {
  articles: readonly WikiArticle[];
  selectedKey: string;
  onClose: () => void;
  onSelect: (key: string) => void;
}) {
  const [query, setQuery] = useState("");
  const filteredArticles = useMemo(() => searchWikiArticles(articles, query), [articles, query]);
  const selectedArticle =
    (selectedKey !== "__all__"
      ? filteredArticles.find((article) => article.key === selectedKey)
      : undefined) ??
    filteredArticles[0] ??
    articles[0];

  return (
    <div
      className="wiki-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="wiki-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wiki-dialog-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <header className="wiki-dialog__header">
          <div>
            <p className="eyebrow">Guía local</p>
            <h2 id="wiki-dialog-title">Información de investigación</h2>
          </div>
          <button type="button" aria-label="Cerrar guía" onClick={onClose}>
            Cerrar
          </button>
        </header>
        <label className="wiki-dialog__search">
          Buscar en las guías
          <input
            type="search"
            aria-label="Buscar en las guías"
            placeholder="Título o contenido"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            autoFocus
          />
        </label>
        <div className="wiki-dialog__layout">
          <nav className="wiki-dialog__list" aria-label="Todas las guías">
            <span className="wiki-dialog__count" role="status" aria-live="polite">
              {filteredArticles.length} guías
            </span>
            {filteredArticles.map((article) => (
              <button
                type="button"
                key={article.key}
                className={article.key === selectedArticle?.key ? "selected" : ""}
                onClick={() => onSelect(article.key)}
              >
                {article.title}
              </button>
            ))}
          </nav>
          <article className="wiki-dialog__article">
            {selectedArticle ? (
              <>
                <h3>{selectedArticle.title}</h3>
                {selectedArticle.entries
                  .filter((entry) => entry.key !== selectedArticle.key)
                  .map((entry, index) => {
                    const content = renderWikiMarkup(entry.value, `wiki-entry-${index}`);
                    return /_(?:h|q)\d+/u.test(entry.key) ? (
                      <h4 key={entry.key}>{content}</h4>
                    ) : (
                      <p key={entry.key}>{content}</p>
                    );
                  })}
              </>
            ) : (
              <p>No hay guías que coincidan con la búsqueda.</p>
            )}
          </article>
        </div>
      </section>
    </div>
  );
}

function ZeroEvidencePanel({
  state,
  ghosts,
  locale,
  onObservation,
  onRemoveObservation,
}: {
  state: CandidateEngineState;
  ghosts: readonly Ghost[];
  locale: Locale;
  onObservation: (observation: CandidateObservation) => void;
  onRemoveObservation: (index: number) => void;
}) {
  const testOptions = useMemo(() => buildZeroEvidenceTestOptions(ghosts, locale), [ghosts, locale]);
  const testById = useMemo(
    () => new Map(testOptions.map((option) => [option.id, option])),
    [testOptions],
  );
  const [speed, setSpeed] = useState("1.7");
  const [sanity, setSanity] = useState("50");
  const [accelerates, setAccelerates] = useState(true);
  const [testId, setTestId] = useState("");
  const [testQuery, setTestQuery] = useState("");
  const [testOpen, setTestOpen] = useState(false);
  const [observed, setObserved] = useState(true);
  const [speedError, setSpeedError] = useState<string | null>(null);
  const [sanityError, setSanityError] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const add = (observation: CandidateObservation) => onObservation(observation);
  const selectedTest = testById.get(testId);
  const filteredTestOptions = useMemo(() => {
    const query = searchValue(testQuery.trim());
    if (!query) return testOptions;
    return testOptions.filter((option) => searchValue(zeroEvidenceTestLabel(option)).includes(query));
  }, [testOptions, testQuery]);
  const summarizeObservation = (observation: CandidateObservation): string => {
    if (observation.kind === "speed") return `${observation.metersPerSecond} m/s`;
    if (observation.kind === "hunt-sanity") return `${observation.sanity}%`;
    if (observation.kind === "los" || observation.kind === "no-los") {
      return observation.accelerates
        ? "Se acelera con línea de visión"
        : "No se acelera con línea de visión";
    }
    if (observation.kind === "confirmation-test" || observation.kind === "elimination-test") {
      const option = testById.get(observation.testId);
      return option
        ? `${option.description} (${observation.observed ? "observada" : "no observada"})`
        : "Prueba de cero evidencias no disponible";
    }
    return "Observación registrada";
  };
  return (
    <section className="zero-evidence-panel" aria-labelledby="zero-evidence-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Modo observación</p>
          <h2 id="zero-evidence-title">Cero evidencias</h2>
        </div>
        <span className="mode-badge">Filtros de evidencia desactivados</span>
      </div>
      <p className="section-help">
        Registra lo que observas. Los candidatos seguirán siendo compatibles hasta que una
        observación registrada los descarte.
      </p>
      <div className="observation-grid">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const value = Number(speed);
            if (!speed.trim() || !Number.isFinite(value) || value < 0) {
              setSpeedError("Introduce una velocidad válida igual o superior a 0.");
              return;
            }
            setSpeedError(null);
            add({ kind: "speed", metersPerSecond: value });
          }}
        >
          <label>
            Velocidad (m/s)
            <input
              aria-label="Observación de velocidad"
              id="zero-evidence-speed"
              name="zero-evidence-speed"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              aria-invalid={speedError ? "true" : undefined}
              aria-describedby={speedError ? "zero-evidence-speed-error" : undefined}
              value={speed}
              onChange={(event) => {
                setSpeed(event.target.value);
                setSpeedError(null);
              }}
            />
            {speedError ? (
              <span id="zero-evidence-speed-error" className="field-error" role="alert">
                {speedError}
              </span>
            ) : null}
          </label>
          <button type="submit">Registrar velocidad</button>
        </form>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const value = Number(sanity);
            if (!sanity.trim() || !Number.isFinite(value) || value < 0 || value > 100) {
              setSanityError("Introduce una cordura entre 0 y 100.");
              return;
            }
            setSanityError(null);
            add({ kind: "hunt-sanity", sanity: value });
          }}
        >
          <label>
            Cordura de cacería (%)
            <input
              aria-label="Observación de cordura de cacería"
              id="zero-evidence-sanity"
              name="zero-evidence-sanity"
              type="number"
              min="0"
              max="100"
              step="1"
              inputMode="decimal"
              aria-invalid={sanityError ? "true" : undefined}
              aria-describedby={sanityError ? "zero-evidence-sanity-error" : undefined}
              value={sanity}
              onChange={(event) => {
                setSanity(event.target.value);
                setSanityError(null);
              }}
            />
            {sanityError ? (
              <span id="zero-evidence-sanity-error" className="field-error" role="alert">
                {sanityError}
              </span>
            ) : null}
          </label>
          <button type="submit">Registrar cordura</button>
        </form>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            add({ kind: "los", accelerates });
          }}
        >
          <label>
            <input
              type="checkbox"
              name="zero-evidence-los"
              checked={accelerates}
              onChange={(event) => setAccelerates(event.target.checked)}
            />{" "}
            Aceleración en LDV
          </label>
          <button type="submit">Registrar aceleración</button>
        </form>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const option = testById.get(testId);
            if (!option) {
              setTestError("Selecciona una prueba de cero evidencias.");
              return;
            }
            setTestError(null);
            add({ kind: option.kind, testId: option.id, observed });
          }}
        >
          <label htmlFor="zero-evidence-test">Prueba de cero evidencias</label>
          <div className="zero-evidence-test-picker">
            <input
            role="combobox"
            aria-label="Prueba de cero evidencias"
            id="zero-evidence-test"
            name="zero-evidence-test"
            required
            autoComplete="off"
            placeholder="Buscar prueba…"
            aria-controls="zero-evidence-test-options"
            aria-expanded={testOpen}
            aria-invalid={testError ? "true" : undefined}
            aria-describedby={testError ? "zero-evidence-test-error" : undefined}
            value={testOpen ? testQuery : selectedTest ? zeroEvidenceTestLabel(selectedTest) : ""}
            onFocus={() => {
              setTestOpen(true);
              setTestQuery("");
            }}
            onChange={(event) => {
              setTestQuery(event.target.value);
              setTestOpen(true);
              setTestId("");
              setTestError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setTestOpen(false);
                return;
              }
              if (event.key === "Enter" && testOpen && filteredTestOptions[0]) {
                event.preventDefault();
                setTestId(filteredTestOptions[0].id);
                setTestQuery("");
                setTestOpen(false);
              }
            }}
            onBlur={() => {
              globalThis.setTimeout(() => setTestOpen(false), 0);
            }}
            />
            {testOpen ? (
              <div
                id="zero-evidence-test-options"
                className="zero-evidence-test-options"
                role="listbox"
                aria-label="Resultados de pruebas"
              >
                {filteredTestOptions.length ? (
                  filteredTestOptions.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="option"
                      aria-selected={option.id === testId}
                      className="zero-evidence-test-option"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setTestId(option.id);
                        setTestQuery("");
                        setTestOpen(false);
                        setTestError(null);
                      }}
                    >
                      {zeroEvidenceTestLabel(option)}
                    </button>
                  ))
                ) : (
                  <span className="zero-evidence-test-empty">No hay pruebas coincidentes.</span>
                )}
              </div>
            ) : null}
          </div>
          {testError ? (
            <span id="zero-evidence-test-error" className="field-error" role="alert">
              {testError}
            </span>
          ) : null}
          <label>
            <input
              type="checkbox"
              name="zero-evidence-test-observed"
              checked={observed}
              onChange={(event) => setObserved(event.target.checked)}
            />{" "}
            Prueba observada
          </label>
          <button type="submit">Registrar prueba</button>
        </form>
      </div>
      <div className="observation-history">
        <h3>Observaciones registradas</h3>
        {state.observations.length ? (
          <ul>
            {state.observations.map((observation, index) => (
              <li key={`${observation.kind}-${index}`}>
                <span>{observationLabel[observation.kind]}</span>
                <span>{summarizeObservation(observation)}</span>
                <button
                  type="button"
                  className="observation-remove"
                  aria-label={`Eliminar observación ${index + 1}`}
                  onClick={() => onRemoveObservation(index)}
                >
                  Eliminar
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>Aún no hay observaciones.</p>
        )}
      </div>
    </section>
  );
}

// Kept isolated for the legacy normalized-map package tests; production renders RawMapPanel.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function MapPanel({ maps, locale }: { maps: DomainMap[]; locale: Locale }) {
  const [selectedMapId, setSelectedMapId] = useState(
    maps.find((item) => item.id === "training-ground")?.id ?? maps[0]?.id ?? "",
  );
  const map = maps.find((item) => item.id === selectedMapId) ?? maps[0];
  if (!map)
    return (
      <section className="empty-state" aria-label="Mapas">
        <h2>Mapas no disponibles</h2>
        <p>No hay datos de mapas locales.</p>
      </section>
    );
  return (
    <section className="map-panel" aria-labelledby="map-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Herramienta sin conexión</p>
          <h2 id="map-title">Mapas</h2>
        </div>
        <span className="mode-badge">Solo local</span>
      </div>
      <label>
        Mapa
        <select value={map.id} onChange={(event) => setSelectedMapId(event.target.value)}>
          {maps.map((item) => (
            <option key={item.id} value={item.id}>
              {text(item.name, locale)}
            </option>
          ))}
        </select>
      </label>
      <div
        className="map-preview"
        role="img"
        aria-label={`Vista previa del mapa ${text(map.name, locale)}`}
      >
        <span>{text(map.name, locale)}</span>
        {map.markers.map((marker) => (
          <span
            className="map-marker"
            style={{ left: `${marker.x * 100}%`, top: `${marker.y * 100}%` }}
            key={marker.id}
            title={marker.label ? text(marker.label, locale) : marker.kind}
          >
            ●
          </span>
        ))}
      </div>
      <ul className="floor-list">
        {map.floors.map((floor) => (
          <li key={floor.id}>
            <strong>{text(floor.name, locale)}</strong>
            <span>
              {floor.width} × {floor.height}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RawMapPanel({
  maps,
  wikiArticles,
  onOpenWiki,
}: {
  maps: RawMapRecord[];
  wikiArticles: readonly WikiArticle[];
  onOpenWiki: (key: string) => void;
}) {
  const [selectedMapId, setSelectedMapId] = useState(maps[0]?.div_id ?? "");
  const [mapSearch, setMapSearch] = useState("");
  const [mapSelectOpen, setMapSelectOpen] = useState(false);
  const [imageZoom, setImageZoom] = useState(1);
  const [imagePan, setImagePan] = useState({ x: 0, y: 0 });
  const [imageDragging, setImageDragging] = useState(false);
  const imageDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const map = maps.find((item) => item.div_id === selectedMapId) ?? maps[0];
  const filteredMaps = useMemo(() => {
    const query = mapSearch.trim().toLocaleLowerCase();
    if (!query) return maps;
    return maps.filter((item) => `${item.name} ${item.div_id}`.toLocaleLowerCase().includes(query));
  }, [mapSearch, maps]);
  if (!map)
    return (
      <section className="empty-state" aria-label="Mapas">
        <h2>Mapas no disponibles</h2>
        <p>No hay datos de mapas locales.</p>
      </section>
    );
  const assetUrl = resolveMapAsset(map.file_url);
  const mapGuides = useMemo(
    () =>
      relatedWikiArticles(
        wikiArticles,
        [map.name, map.div_id, map.extra],
        ["farmhouse", "ferryman", "lighthouse", "ranger", "sm", "apoc", "achievement", "xp"],
        8,
      ),
    [map.div_id, map.extra, map.name, wikiArticles],
  );
  const fields: ReadonlyArray<[string, string]> = [
    ["ID", String(map.id)],
    ["div_id", map.div_id],
    ["file_url", map.file_url],
    ["Tamaño", map.size],
    ["Nombre", map.name],
    ["extra", map.extra],
    ["event_url", map.event_url || '""'],
    ["category", map.category === null ? "null" : String(map.category)],
  ];
  return (
    <section className="map-panel" aria-labelledby="map-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Herramienta sin conexión</p>
          <h2 id="map-title">Mapas</h2>
        </div>
        <span className="mode-badge">Solo local</span>
      </div>
      <div className="map-select">
        <span className="map-select-label">Mapa</span>
        <button
          type="button"
          className="map-select-trigger"
          aria-haspopup="listbox"
          aria-expanded={mapSelectOpen}
          aria-label="Mapa"
          onClick={() => setMapSelectOpen((open) => !open)}
        >
          <span>{map.name}</span>
          <span aria-hidden="true">▾</span>
        </button>
        {mapSelectOpen ? (
          <div className="map-select-menu">
            <input
              className="map-search-input"
              type="search"
              value={mapSearch}
              onChange={(event) => setMapSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setMapSelectOpen(false);
              }}
              placeholder="Nombre o identificador"
              aria-label="Buscar casa"
              autoComplete="off"
              autoFocus
            />
            <div className="map-search-summary" role="status" aria-live="polite">
              {mapSearch.trim()
                ? `${filteredMaps.length} resultado${filteredMaps.length === 1 ? "" : "s"} filtrado${filteredMaps.length === 1 ? "" : "s"}`
                : `${filteredMaps.length} resultados`}
            </div>
            <ul className="map-search-results" aria-label="Resultados de casas" role="listbox">
              {filteredMaps.map((item) => (
                <li key={item.div_id} role="option" aria-selected={item.div_id === map.div_id}>
                  <button
                    type="button"
                    aria-label={item.name}
                    className={item.div_id === map.div_id ? "selected" : ""}
                    onClick={() => {
                      setSelectedMapId(item.div_id);
                      setMapSelectOpen(false);
                      setMapSearch("");
                      setImageZoom(1);
                      setImagePan({ x: 0, y: 0 });
                    }}
                  >
                    <span>{item.name}</span>
                    <small>{item.div_id}</small>
                  </button>
                </li>
              ))}
            </ul>
            {filteredMaps.length === 0 ? (
              <p className="map-search-empty">No hay casas que coincidan.</p>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className={`map-preview${imageDragging ? " map-is-dragging" : ""}`}>
        {assetUrl ? (
          <>
            <img
              src={assetUrl}
              alt={`Mapa ${map.name}`}
              draggable={false}
              onPointerDown={(event) => {
                if (imageZoom <= 1 || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                imageDragRef.current = {
                  pointerId: event.pointerId,
                  startX: event.clientX,
                  startY: event.clientY,
                  originX: imagePan.x,
                  originY: imagePan.y,
                };
                setImageDragging(true);
              }}
              onPointerMove={(event) => {
                const drag = imageDragRef.current;
                if (!drag || drag.pointerId !== event.pointerId) return;
                const maxX = (event.currentTarget.clientWidth * (imageZoom - 1)) / 2;
                const maxY = (event.currentTarget.clientHeight * (imageZoom - 1)) / 2;
                setImagePan({
                  x: Math.max(-maxX, Math.min(maxX, drag.originX + event.clientX - drag.startX)),
                  y: Math.max(-maxY, Math.min(maxY, drag.originY + event.clientY - drag.startY)),
                });
              }}
              onPointerUp={(event) => {
                if (imageDragRef.current?.pointerId !== event.pointerId) return;
                imageDragRef.current = null;
                setImageDragging(false);
                event.currentTarget.releasePointerCapture?.(event.pointerId);
              }}
              onPointerCancel={() => {
                imageDragRef.current = null;
                setImageDragging(false);
              }}
              style={{
                transform: `translate(${imagePan.x}px, ${imagePan.y}px) scale(${imageZoom})`,
              }}
            />
            <div className="map-zoom-controls" aria-label="Controles de zoom del mapa">
              <button
                type="button"
                aria-label="Reducir zoom"
                onClick={() => {
                  const nextZoom = Math.max(1, imageZoom - 0.25);
                  setImageZoom(nextZoom);
                  if (nextZoom === 1) setImagePan({ x: 0, y: 0 });
                }}
              >
                −
              </button>
              <button
                type="button"
                aria-label="Restablecer zoom"
                onClick={() => {
                  setImageZoom(1);
                  setImagePan({ x: 0, y: 0 });
                }}
              >
                {Math.round(imageZoom * 100)}%
              </button>
              <button
                type="button"
                aria-label="Aumentar zoom"
                onClick={() => setImageZoom(Math.min(2.5, imageZoom + 0.25))}
              >
                +
              </button>
            </div>
          </>
        ) : (
          <span>Asset no disponible</span>
        )}
      </div>
      <dl className="map-metadata">
        {fields.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <WikiGuideLinks
        title="Guías relacionadas con mapas"
        articles={mapGuides}
        total={wikiArticles.length}
        onOpenWiki={onOpenWiki}
        onOpenAll={() => onOpenWiki("__all__")}
      />
    </section>
  );
}

const shortcutKeyAliases: Readonly<Record<string, string>> = {
  " ": "SPACE",
  Escape: "ESC",
  ArrowUp: "UP",
  ArrowDown: "DOWN",
  ArrowLeft: "LEFT",
  ArrowRight: "RIGHT",
  PageUp: "PAGEUP",
  PageDown: "PAGEDOWN",
  Backspace: "BACKSPACE",
  Delete: "DELETE",
  Insert: "INSERT",
  Home: "HOME",
  End: "END",
  Tab: "TAB",
  Enter: "ENTER",
};

function shortcutKey(event: React.KeyboardEvent<HTMLInputElement>): string | null {
  const key = shortcutKeyAliases[event.key] ?? event.key.toUpperCase();
  if (["CONTROL", "SHIFT", "ALT", "META"].includes(key)) return null;
  const modifiers = [
    event.ctrlKey ? "CTRL" : null,
    event.altKey ? "ALT" : null,
    event.shiftKey ? "SHIFT" : null,
    event.metaKey ? "SUPER" : null,
  ].filter((modifier): modifier is string => modifier !== null);
  return [...modifiers, key].join("+");
}

const hotkeyFields = [
  ["toggleOverlay", "settings.toggleOverlay"],
  ["toggleInteraction", "settings.toggleInteraction"],
  ["hideEvidence", "settings.hideEvidence"],
  ["hideTimerHunt", "settings.hideTimerHunt"],
  ["hideTimerIncense", "settings.hideTimerIncense"],
  ["hideTimerCooldown", "settings.hideTimerCooldown"],
  ["hideBpm", "settings.hideBpm"],
  ["hideControls", "settings.hideControls"],
  ["hideMaps", "settings.hideMaps"],
  ["toggleHunt", "settings.toggleHunt"],
  ["resetHunt", "settings.resetHunt"],
  ["toggleIncense", "settings.toggleIncense"],
  ["resetIncense", "settings.resetIncense"],
  ["toggleCooldown", "settings.toggleCooldown"],
  ["resetCooldown", "settings.resetCooldown"],
  ["startBpm", "settings.startBpm"],
  ["bpmTap", "settings.bpmTap"],
  ["stopBpm", "settings.stopBpm"],
  ["resetBpm", "settings.resetBpm"],
] as const;

function HotkeyFields({
  document,
  onChange,
}: {
  document: SettingsDocument;
  onChange: (next: SettingsDocument) => void;
}) {
  const t = createTranslator(UI_LOCALE);
  return (
    <fieldset className="hotkey-fields">
      <legend>{t("settings.hotkeys")}</legend>
      {hotkeyFields.map(([key, translationKey]) => (
        <label key={key}>
          {t(translationKey)}
          <input
            value={document.settings.hotkeys[key]}
            aria-label={t(translationKey)}
            onKeyDown={(event) => {
              const shortcut = shortcutKey(event);
              if (!shortcut) return;
              event.preventDefault();
              onChange({
                ...document,
                settings: {
                  ...document.settings,
                  hotkeys: { ...document.settings.hotkeys, [key]: shortcut },
                },
              });
            }}
            onChange={(event) =>
              onChange({
                ...document,
                settings: {
                  ...document.settings,
                  hotkeys: { ...document.settings.hotkeys, [key]: event.target.value },
                },
              })
            }
          />
        </label>
      ))}
    </fieldset>
  );
}

function SettingsPanel({
  document,
  onChange,
  onReset,
  ghostAudio,
  footstepLoop,
  previewSpeed,
}: {
  document: SettingsDocument;
  onChange: (next: SettingsDocument) => void;
  onReset: () => void;
  ghostAudio?: GhostSpeedAudioPlayer;
  footstepLoop?: Pick<FootstepLoopPlayer, "play" | "stop">;
  previewSpeed: number;
}) {
  const locale: Locale = UI_LOCALE;
  const t = createTranslator(locale);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [manualBpm, setManualBpm] = useState(() => Math.round((previewSpeed / 1.7) * 120));
  const update = (patch: Partial<SettingsDocument["settings"]>) =>
    onChange({ ...document, settings: { ...document.settings, ...patch } });
  const updateAccessibility = (patch: Partial<AccessibilitySettings>) =>
    onChange({ ...document, accessibility: { ...document.accessibility, ...patch } });
  return (
    <section className="settings-panel" aria-labelledby="settings-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">{t("settings.title")}</p>
          <h2 id="settings-title">{t("settings.title")}</h2>
        </div>
        <span className="mode-badge">{t("settings.saved")}</span>
      </div>
      <p className="section-help">{t("settings.description")}</p>
      <div className="settings-grid">
        <label>
          {t("settings.theme")}
          <select
            aria-label={t("settings.theme")}
            value={document.settings.theme}
            onChange={(event) => {
              const value = event.target.value;
              if (value === "dark" || value === "light" || value === "system")
                update({ theme: value });
            }}
          >
            <option value="dark">{t("settings.dark")}</option>
            <option value="light">{t("settings.light")}</option>
            <option value="system">{t("settings.system")}</option>
          </select>
        </label>
        <label>
          {t("settings.opacity")} ({formatDecimal(document.settings.overlay.opacity, locale)})
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={document.settings.overlay.opacity}
            aria-label={t("settings.opacity")}
            onChange={(event) =>
              update({
                overlay: { ...document.settings.overlay, opacity: Number(event.target.value) },
              })
            }
          />
        </label>
        <label>
          {t("settings.scale")} ({formatDecimal(document.settings.overlay.scale, locale)}×)
          <input
            type="range"
            min="0.8"
            max="1.5"
            step="0.05"
            value={document.settings.overlay.scale}
            aria-label={t("settings.scale")}
            onChange={(event) =>
              update({
                overlay: { ...document.settings.overlay, scale: Number(event.target.value) },
              })
            }
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={document.settings.overlay.clickThrough}
            onChange={(event) =>
              update({
                overlay: { ...document.settings.overlay, clickThrough: event.target.checked },
              })
            }
          />
          {t("settings.clickThrough")}
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={document.accessibility.reducedMotion}
            onChange={(event) => updateAccessibility({ reducedMotion: event.target.checked })}
          />
          {t("settings.reducedMotion")}
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={document.accessibility.highContrast}
            onChange={(event) => updateAccessibility({ highContrast: event.target.checked })}
          />
          {t("settings.highContrast")}
        </label>
        <label>
          {t("settings.volume")} ({formatDecimal(document.settings.audio.volume * 100, locale)}%)
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={document.settings.audio.volume}
            aria-label={t("settings.volume")}
            onChange={(event) =>
              (() => {
                const volume = Number(event.target.value);
                update({ audio: { ...document.settings.audio, volume } });
                try {
                  ghostAudio?.setVolume(volume);
                } catch (reason) {
                  setAudioError(reason instanceof Error ? reason.message : String(reason));
                }
              })()
            }
          />
        </label>
        <label>
          {t("settings.footsteps")}
          <select
            aria-label={t("settings.footsteps")}
            value={document.settings.audio.footsteps}
            onChange={(event) => {
              const value = event.target.value;
              if (value === "wood" || value === "concrete" || value === "carpet") {
                update({ audio: { ...document.settings.audio, footsteps: value } });
              }
            }}
          >
            <option value="wood">{t("settings.wood")}</option>
            <option value="concrete">{t("settings.concrete")}</option>
            <option value="carpet">{t("settings.carpet")}</option>
          </select>
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={document.settings.audio.timerAudio}
            onChange={(event) =>
              update({ audio: { ...document.settings.audio, timerAudio: event.target.checked } })
            }
          />
          {t("settings.timerAudio")}
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={document.settings.audio.muted}
            onChange={(event) => {
              const muted = event.target.checked;
              update({ audio: { ...document.settings.audio, muted } });
              if (muted) footstepLoop?.stop();
              void ghostAudio
                ?.setMuted(muted)
                .catch((reason: unknown) =>
                  setAudioError(reason instanceof Error ? reason.message : String(reason)),
                );
            }}
          />
          {t("audio.muted")}
        </label>
        <div className="audio-preview-controls" aria-label={t("bpm.title")}>
          <label>
            BPM de pasos
            <input
              type="number"
              min="1"
              max="400"
              step="1"
              value={manualBpm}
              onChange={(event) => setManualBpm(Number(event.target.value) || 1)}
            />
          </label>
          <button
            type="button"
            disabled={!ghostAudio && !footstepLoop}
            onClick={() => {
              setAudioError(null);
              if (footstepLoop) {
                try {
                  footstepLoop.play(
                    manualBpm,
                    DEFAULT_FOOTSTEP_PREVIEW_DURATION_MS,
                    document.settings.audio.volume,
                  );
                } catch (reason) {
                  setAudioError(reason instanceof Error ? reason.message : String(reason));
                }
                return;
              }
              void ghostAudio
                ?.preview({
                  speedMetersPerSecond: previewSpeed,
                  surface: document.settings.audio.footsteps,
                })
                .catch((reason: unknown) =>
                  setAudioError(reason instanceof Error ? reason.message : String(reason)),
                );
            }}
          >
            {t("audio.preview")}
          </button>
          <button
            type="button"
            disabled={!ghostAudio && !footstepLoop}
            onClick={() => (
              footstepLoop?.stop(),
              void ghostAudio
                ?.stop()
                .catch((reason: unknown) =>
                  setAudioError(reason instanceof Error ? reason.message : String(reason)),
                )
            )}
          >
            {t("audio.stop")}
          </button>
          {audioError ? (
            <span role="alert">
              {t("audio.previewFailed")} {audioError}
            </span>
          ) : null}
        </div>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={document.settings.timers.autoCooldown}
            onChange={(event) =>
              update({
                timers: { ...document.settings.timers, autoCooldown: event.target.checked },
              })
            }
          />
          {t("settings.autoCooldown")}
        </label>
        <label>
          {t("settings.bpmPrecision")}
          <input
            type="number"
            min="0.01"
            max="10"
            step="0.01"
            value={document.settings.bpmPrecision}
            aria-label={t("settings.bpmPrecision")}
            onChange={(event) => {
              const value = Number(event.target.value);
              if (Number.isFinite(value) && value > 0) update({ bpmPrecision: value });
            }}
          />
        </label>
        <label>
          {t("settings.selectedMap")}
          <input
            aria-label={t("settings.selectedMap")}
            value={document.settings.selectedMapId ?? ""}
            onChange={(event) => update({ selectedMapId: event.target.value || null })}
          />
        </label>
        <label>
          {t("settings.displayMode")}
          <select
            aria-label={t("settings.displayMode")}
            value={document.settings.displayMode}
            onChange={(event) => {
              const value = event.target.value;
              if (value === "windowed" || value === "borderless") update({ displayMode: value });
            }}
          >
            <option value="windowed">{t("settings.windowed")}</option>
            <option value="borderless">{t("settings.borderless")}</option>
          </select>
        </label>
        <HotkeyFields document={document} onChange={onChange} />
      </div>
      <div className="settings-danger-zone">
        <p>{t("settings.resetDescription")}</p>
        <button type="button" onClick={onReset}>
          {t("settings.reset")}
        </button>
      </div>
    </section>
  );
}

function PanelFrame({
  id,
  title,
  state,
  onCollapse,
  onHide,
  onFocus,
  onDrag,
  onResizeStart,
  onResize,
  resizeMode = "vertical",
  children,
}: {
  id: PanelId;
  title: string;
  state: DistributedPanelState;
  onCollapse: (id: PanelId) => void;
  onHide: (id: PanelId) => void;
  onFocus: (id: PanelId) => void;
  onDrag: (id: PanelId, event: React.PointerEvent<HTMLButtonElement>) => void;
  onResizeStart: (id: PanelId, event: React.PointerEvent<HTMLButtonElement>) => void;
  onResize: (id: PanelId, delta: number, axis?: "x" | "y") => void;
  resizeMode?: "vertical" | "both";
  children: React.ReactNode;
}) {
  if (!state.visible) return null;
  const titleId = `distributed-${id}-title`;
  return (
    <section
      className={`distributed-panel distributed-panel-${id}`}
      role="region"
      aria-labelledby={titleId}
      onFocus={() => onFocus(id)}
    >
      <header className="distributed-panel__header">
        <h2 id={titleId}>{title}</h2>
        <div className="distributed-panel__actions">
          <button
            type="button"
            aria-expanded={!state.collapsed}
            aria-label={`${state.collapsed ? "Expandir" : "Contraer"} ${title}`}
            title={`${state.collapsed ? "Expandir" : "Contraer"} ${title}`}
            onClick={() => onCollapse(id)}
          >
            <span aria-hidden="true">{state.collapsed ? "＋" : "−"}</span>
          </button>
          <button
            type="button"
            aria-label={`Ocultar ${title}`}
            title={`Ocultar ${title}`}
            onClick={() => onHide(id)}
          >
            <span aria-hidden="true">×</span>
          </button>
          <button
            type="button"
            className="panel-drag-handle"
            aria-label={`Mover ${title}`}
            title={`Mover ${title}`}
            onPointerDown={(event) => onDrag(id, event)}
          >
            <span aria-hidden="true">⋮⋮</span> Mover panel
          </button>
        </div>
      </header>
      {!state.collapsed ? <div className="distributed-panel__body">{children}</div> : null}
      {!state.collapsed ? (
        <button
          type="button"
          className={`panel-resize-handle${resizeMode === "both" ? " panel-resize-handle--both" : ""}`}
          aria-label={
            resizeMode === "both" ? `Cambiar tamaño de ${title}` : `Cambiar altura de ${title}`
          }
          title={`${resizeMode === "both" ? "Cambiar tamaño" : "Cambiar altura"} de ${title} (arrastra o usa las flechas)`}
          onPointerDown={(event) => onResizeStart(id, event)}
          onKeyDown={(event) => {
            if (event.key === "ArrowUp") {
              event.preventDefault();
              onResize(id, -24);
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              onResize(id, 24);
            } else if (resizeMode === "both" && event.key === "ArrowLeft") {
              event.preventDefault();
              onResize(id, -24, "x");
            } else if (resizeMode === "both" && event.key === "ArrowRight") {
              event.preventDefault();
              onResize(id, 24, "x");
            }
          }}
        >
          <span aria-hidden="true">{resizeMode === "both" ? "↘" : "↕"}</span>
        </button>
      ) : null}
    </section>
  );
}

function DistributedPanels({
  activePanel,
  catalog,
  candidateState,
  candidateResults,
  candidateCount,
  locale,
  search,
  expanded,
  selectedGhostId,
  wikiArticles,
  onOpenWiki,
  timerState,
  bpmState,
  settingsDocument,
  panelStates,
  mode,
  interactionMessage,
  onSearch,
  onClearFilters,
  onCycle,
  onPreviewFootsteps,
  onSelect,
  onObservation,
  onRemoveObservation,
  onToggleZeroEvidence,
  onTimerToggle,
  onTimerStop,
  onTimerReset,
  onBpmStart,
  onBpmTap,
  onBpmStop,
  onModeToggle,
  onCollapse,
  onHide,
  onShow,
  onFocus,
  onDrag,
  onResizeStart,
  onResize,
  onReset,
  onResetSettings,
  onSettingsChange,
  onRescue,
}: {
  activePanel?: PanelId | undefined;
  catalog: Extract<CatalogState, { status: "ready" }>;
  candidateState: CandidateEngineState;
  candidateResults: CandidateResult[];
  candidateCount: number;
  locale: Locale;
  search: string;
  expanded: Set<string>;
  selectedGhostId: string | null;
  wikiArticles: readonly WikiArticle[];
  onOpenWiki: (key: string) => void;
  timerState: TimerEngineSnapshot;
  bpmState: AudioSessionSnapshot;
  settingsDocument: SettingsDocument;
  panelStates: DistributedPanelStates;
  mode: OverlayMode;
  interactionMessage: string;
  onSearch: (value: string) => void;
  onClearFilters: () => void;
  onCycle: (id: string) => void;
  onPreviewFootsteps: (ghost: Ghost) => void;
  onSelect: (ghostId: string) => void;
  onObservation: (observation: CandidateObservation) => void;
  onRemoveObservation: (index: number) => void;
  onToggleZeroEvidence: () => void;
  onTimerToggle: (kind: TimerKind) => void;
  onTimerStop: (kind: TimerKind) => void;
  onTimerReset: (kind: TimerKind) => void;
  onBpmStart: () => void;
  onBpmTap: () => void;
  onBpmStop: () => void;
  onModeToggle: () => void;
  onCollapse: (id: PanelId) => void;
  onHide: (id: PanelId) => void;
  onShow: (id: PanelId) => void;
  onFocus: (id: PanelId) => void;
  onDrag: (id: PanelId, event: React.PointerEvent<HTMLButtonElement>) => void;
  onResizeStart: (id: PanelId, event: React.PointerEvent<HTMLButtonElement>) => void;
  onResize: (id: PanelId, delta: number, axis?: "x" | "y") => void;
  onReset: () => void;
  onResetSettings: () => void;
  onSettingsChange: (next: SettingsDocument) => void;
  onRescue: () => void;
}) {
  const t = createTranslator(locale);
  const copy = getOverlayDisplayCopy(locale);
  const panelTitle = (id: PanelId, fallback: string) => {
    if (id === "timer-hunt") return `${t("timer.hunt")} (temporizador)`;
    if (id === "timer-incense") return `${t("timer.incense")} (temporizador)`;
    if (id === "timer-cooldown") return `${t("timer.cooldown")} (temporizador)`;
    if (id === "maps") return "Mapas";
    return copy.panels[id] ?? fallback;
  };
  const panelDisplayName = (id: PanelId) => {
    if (id === "timer-hunt") return panelTitle(id, "Temporizador de cacería");
    if (id === "timer-incense") return panelTitle(id, "Temporizador de incienso");
    if (id === "timer-cooldown") return panelTitle(id, "Temporizador de enfriamiento");
    if (id === "evidence") return "Evidencias";
    if (id === "bpm") return "BPM";
    if (id === "controls") return "Controles";
    if (id === "maps") return "Mapas";
    return id;
  };
  const timers = new Map(timerState.timers.map((timer) => [timer.kind, timer]));
  const renderPanel = (id: PanelId, title: string, children: React.ReactNode) => (
    <PanelFrame
      key={id}
      id={id}
      title={title}
      state={panelStates[id]}
      onCollapse={onCollapse}
      onHide={onHide}
      onFocus={onFocus}
      onDrag={onDrag}
      onResizeStart={onResizeStart}
      onResize={onResize}
      resizeMode={panelResizeModes[id]}
    >
      {children}
    </PanelFrame>
  );
  const shouldRender = (id: PanelId) => activePanel === undefined || activePanel === id;
  return (
    <div
      className="distributed-overlay"
      data-panel={activePanel}
      aria-label="Paneles de investigación distribuidos"
    >
      {shouldRender("evidence")
        ? renderPanel(
            "evidence",
            panelTitle("evidence", "Evidencias y candidatos"),
            <>
              <CompactInvestigationPane
                evidences={catalog.evidences}
                ghosts={catalog.ghosts}
                rawGhosts={catalog.rawGhosts}
                onSelect={onSelect}
                candidateState={candidateState}
                candidateResults={candidateResults}
                candidateCount={candidateCount}
                locale={locale}
                search={search}
                expanded={expanded}
                selectedGhostId={selectedGhostId}
                wikiArticles={wikiArticles}
                onOpenWiki={onOpenWiki}
                showInfo
                onSearch={onSearch}
                onClearFilters={onClearFilters}
                onCycle={onCycle}
                onPreviewFootsteps={onPreviewFootsteps}
                onToggleZeroEvidence={onToggleZeroEvidence}
                zeroEvidencePanel={
                  candidateState.difficulty.zeroEvidence ? (
                    <ZeroEvidencePanel
                      state={candidateState}
                      ghosts={catalog.ghosts}
                      locale={locale}
                      onObservation={onObservation}
                      onRemoveObservation={onRemoveObservation}
                    />
                  ) : null
                }
              />
            </>,
          )
        : null}
      {timerPanelDefinitions.map(({ id, kind }) =>
        shouldRender(id)
          ? renderPanel(
              id,
              panelTitle(id, `Temporizador de ${kind}`),
              <div className="timer-panel-content">
                <TimerCard
                  kind={kind}
                  locale={locale}
                  timer={timers.get(kind)}
                  onToggle={() => onTimerToggle(kind)}
                  onStop={() => onTimerStop(kind)}
                  onReset={() => onTimerReset(kind)}
                />
              </div>,
            )
          : null,
      )}
      {shouldRender("bpm")
        ? renderPanel(
            "bpm",
            panelTitle("bpm", "BPM y movimiento"),
            <div className="bpm-panel-content" aria-live="polite" aria-label={t("bpm.title")}>
              <div className="bpm-panel-metrics">
                <div className="bpm-panel-metric">
                  <span>{t("bpm.title")}</span>
                  <strong className="bpm-value">
                    {bpmState.measurement.bpm === null
                      ? "—"
                      : formatDecimal(bpmState.measurement.bpm, locale)}
                  </strong>
                </div>
                <div className="bpm-panel-metric">
                  <span>m/s</span>
                  <strong className="bpm-value">
                    {bpmState.measurement.metersPerSecond === null
                      ? "—"
                      : formatDecimal(bpmState.measurement.metersPerSecond, locale)}
                  </strong>
                </div>
              </div>
              <BpmLineChart measurement={bpmState.measurement} locale={locale} />
              <div className="bpm-panel-actions">
                <button type="button" onClick={onBpmStart} disabled={bpmState.state === "running"}>
                  {t("bpm.start")}
                </button>
                <button type="button" onClick={onBpmTap} disabled={bpmState.state !== "running"}>
                  {t("bpm.tap")}
                </button>
                <button type="button" onClick={onBpmStop} disabled={bpmState.state !== "running"}>
                  {t("bpm.stop")}
                </button>
              </div>
            </div>,
          )
        : null}
      {shouldRender("maps")
        ? renderPanel(
            "maps",
            panelTitle("maps", "Mapas"),
            <RawMapPanel maps={catalog.maps} wikiArticles={wikiArticles} onOpenWiki={onOpenWiki} />,
          )
        : null}
      {shouldRender("controls")
        ? renderPanel(
            "controls",
            panelTitle("controls", "Controles"),
            <div className="controls-panel-content">
              <p role="status" aria-live="polite">
                {interactionMessage}
              </p>
              <button type="button" onClick={onModeToggle}>
                {mode === "edit" ? t("controls.gameplay") : t("controls.edit")}
              </button>
              <p className="controls-shortcut-hint">
                {t("settings.toggleOverlay")}: {" "}
                <kbd>{settingsDocument.settings.hotkeys.toggleOverlay}</kbd>
              </p>
              <p className="controls-shortcut-hint">
                Pulsa Alt para mostrar el cursor e interactuar con los paneles
              </p>
              <div className="panel-recovery-actions">
                {panelIds
                  .filter((id) => !panelStates[id].visible)
                  .map((id) => (
                    <button type="button" key={id} onClick={() => onShow(id)}>
                      {t("controls.showPanel", { panel: panelDisplayName(id) })}
                    </button>
                  ))}
                <button type="button" onClick={onRescue}>
                  {t("controls.rescue")} (Ctrl+Shift+I)
                </button>
              </div>
              <div className="controls-secondary-actions">
                <button type="button" onClick={onReset}>
                  Restablecer investigación
                </button>
                <button type="button" onClick={onResetSettings}>
                  {t("controls.resetLayout")}
                </button>
              </div>
              <details className="controls-hotkeys">
                <summary>{t("settings.hotkeys")}</summary>
                <HotkeyFields document={settingsDocument} onChange={onSettingsChange} />
              </details>
              <WikiGuideLinks
                title="Guías útiles"
                articles={relatedWikiArticles(
                  wikiArticles,
                  [],
                  [
                    "cursed",
                    "ouija",
                    "monkey",
                    "music",
                    "tarot",
                    "voodoo",
                    "weather",
                    "blood",
                    "clear",
                    "fog",
                    "heavy_rain",
                    "light_rain",
                    "snow",
                    "sunrise",
                    "windy",
                    "hunt",
                    "achievement",
                    "emf",
                    "spirit_box",
                    "ghost_speed",
                    "los",
                  ],
                  8,
                )}
                total={wikiArticles.length}
                onOpenWiki={onOpenWiki}
                onOpenAll={() => onOpenWiki("__all__")}
              />
            </div>,
          )
        : null}
    </div>
  );
}

export function OverlayApp({
  services,
  initialViewMode = "full",
  panelId,
  ownsWindowLifecycle = true,
}: {
  services: OverlayServices;
  initialViewMode?: ViewMode;
  panelId?: PanelId | undefined;
  /** Only the hidden controller creates/configures the shared panel surface. */
  ownsWindowLifecycle?: boolean;
}) {
  const settingsStore = useMemo(
    () => services.settings ?? new SettingsStore(),
    [services.settings],
  );
  // A saved click-through preference must never strand a fresh launch without
  // pointer input. Overlay mode is always an explicit per-session action.
  const initialSettingsDocument = useMemo(() => {
    const loaded = settingsStore.load().settings;
    const spanishSettings = {
      ...loaded,
      settings: { ...loaded.settings, locale: UI_LOCALE },
    };
    if (!loaded.settings.overlay.clickThrough && loaded.settings.locale === UI_LOCALE)
      return spanishSettings;
    return {
      ...spanishSettings,
      settings: {
        ...spanishSettings.settings,
        overlay: { ...loaded.settings.overlay, clickThrough: false },
      },
    };
  }, [settingsStore]);
  const [settingsDocument, setSettingsDocument] =
    useState<SettingsDocument>(initialSettingsDocument);
  const settings = settingsDocument.settings;
  const locale: Locale = UI_LOCALE;
  const t = createTranslator(locale);
  const ghostAudio = useMemo(() => {
    if (services.ghostAudio) return services.ghostAudio;
    return new GhostSpeedAudioPlayer(createWebAudioOutputAdapter());
  }, [services.ghostAudio]);
  const footstepLoop = useMemo(
    () =>
      services.footstepLoop ??
      (services.ghostAudio ? undefined : new FootstepLoopPlayer(footstepAudioUrl)),
    [services.footstepLoop, services.ghostAudio],
  );
  useEffect(() => {
    if (!ghostAudio) return;
    ghostAudio.setVolume(settings.audio.volume);
    void ghostAudio.setMuted(settings.audio.muted);
  }, [ghostAudio, services.ghostAudio, settings.audio.muted, settings.audio.volume]);
  useEffect(() => {
    if (!ghostAudio || services.ghostAudio === ghostAudio) return;
    return () => void ghostAudio.dispose();
  }, [ghostAudio, services.ghostAudio]);
  useEffect(() => () => footstepLoop?.stop(), [footstepLoop]);
  // Native panel bounds are persisted by the controller in physical
  // coordinates. Keep the legacy localStorage position seam only for the
  // single-window fallback; mixing both stores lets one renderer overwrite the
  // native source of truth.
  const layout = services.layout ?? (services.windowPort?.initialize ? undefined : localLayout);
  const panelLoadingTitle = panelId
    ? panelId === "timer-hunt"
      ? `${t("timer.hunt")} (temporizador)`
      : panelId === "timer-incense"
        ? `${t("timer.incense")} (temporizador)`
        : panelId === "timer-cooldown"
          ? `${t("timer.cooldown")} (temporizador)`
          : panelId === "maps"
            ? "Mapas"
            : panelId === "evidence"
              ? "Evidencias"
              : panelId === "bpm"
                ? "BPM"
                : "Controles"
    : null;
  const [catalog, setCatalog] = useState<CatalogState>({ status: "loading" });
  const [candidateState, setCandidateState] = useState<CandidateEngineState>(() =>
    services.candidateEngine.initialState({ locale }),
  );
  const [viewMode, setViewMode] = useState<ViewMode>(initialViewMode);
  const [panel, setPanel] = useState<Panel>("journal");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selectedGhostId, setSelectedGhostId] = useState<string | null>(null);
  const [wikiDialogKey, setWikiDialogKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState(() => settings.overlay.position);
  const [opacity, setOpacity] = useState(() => settings.overlay.opacity);
  const [scale, setScale] = useState(() => settings.overlay.scale);
  const [panelStates, setPanelStates] = useState<DistributedPanelStates>(distributedPanelDefaults);
  const [panelMode, setPanelMode] = useState<OverlayMode>("edit");
  const [panelActionError, setPanelActionError] = useState<string | null>(null);
  const altInteractionActive = useRef(false);
  const panelModeRef = useRef(panelMode);
  useEffect(() => {
    panelModeRef.current = panelMode;
  }, [panelMode]);
  const [dragOrigin, setDragOrigin] = useState<{
    pointerX: number;
    pointerY: number;
    x: number;
    y: number;
  } | null>(null);
  const [resizeOrigin, setResizeOrigin] = useState<{
    id: PanelId;
    pointerId: number;
    pointerX: number;
    pointerY: number;
    width: number;
    height: number;
  } | null>(null);
  const timerState = useTimerState(services.timers, services.timerRenderClock);
  const bpmState = useBpmState(services.bpm);
  const timerCompletionSound = useMemo(() => new TimerCompletionSoundPlayer(), []);

  useEffect(() => {
    if (panelId) return;
    const unsubscribe = services.timers.subscribeEvents((event) => {
      if (event.type !== "completed") return;
      if (settings.audio.muted || !settings.audio.timerAudio) return;
      try {
        timerCompletionSound.play(event.timer.kind, settings.audio.volume);
      } catch (reason) {
        setError(
          reason instanceof Error ? reason.message : "No se pudo reproducir el sonido del timer",
        );
      }
    });
    return unsubscribe;
  }, [panelId, services.timers, settings.audio.muted, settings.audio.timerAudio, settings.audio.volume, timerCompletionSound]);

  useEffect(() => () => timerCompletionSound.dispose(), [timerCompletionSound]);

  useEffect(() => {
    return () => {
      services.timers.resetAll();
      void services.bpm.stop();
    };
  }, [services.bpm, services.timers]);

  const notifySettingsChanged = services.settingsChanged;
  const persistSettings = useCallback(
    (next: SettingsDocument) => {
      try {
        const saved = settingsStore.save({
          ...next,
          settings: { ...next.settings, locale: UI_LOCALE },
        });
        setSettingsDocument(saved);
        notifySettingsChanged?.(saved);
        setError(null);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "No se pudieron guardar los ajustes");
      }
    },
    [notifySettingsChanged, settingsStore],
  );

  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = getLocaleDirection(locale);
    root.dataset.theme = settings.theme;
    root.dataset.reducedMotion = String(settingsDocument.accessibility.reducedMotion);
    root.dataset.highContrast = String(settingsDocument.accessibility.highContrast);
    return () => {
      delete root.dataset.reducedMotion;
      delete root.dataset.highContrast;
    };
  }, [
    locale,
    settings.theme,
    settingsDocument.accessibility.highContrast,
    settingsDocument.accessibility.reducedMotion,
  ]);

  useEffect(() => {
    setOpacity(settings.overlay.opacity);
    setScale(settings.overlay.scale);
    setPosition(settings.overlay.position);
    setCandidateState((state) => (state.locale === locale ? state : { ...state, locale }));
  }, [locale, settings.overlay.opacity, settings.overlay.position, settings.overlay.scale]);

  useEffect(() => {
    const windowPort = services.windowPort;
    if (!windowPort?.subscribeState) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void windowPort
      .subscribeState((state) => {
        if (!active) return;
        windowPort.applyState?.(state);
        setPanelMode(state.mode);
        setPanelStates(
          Object.fromEntries(
            panelIds.map((id) => [
              id,
              { visible: state.panels[id].visible, collapsed: state.panels[id].collapsed },
            ]),
          ) as DistributedPanelStates,
        );
      })
      .then((cleanup) => {
        if (active) unsubscribe = cleanup;
        else cleanup();
      })
      .catch((reason: unknown) => {
        if (active)
          setPanelActionError(
            `La sincronización del estado de los paneles no está disponible: ${reason instanceof Error ? reason.message : String(reason)}`,
          );
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [services.windowPort]);

  useEffect(() => {
    // Native panel controllers apply the safe edit-mode baseline as part of
    // their all-panels initialization. Calling the fan-out methods here would
    // race that lifecycle while the remaining panel windows are still being
    // materialized (notably for the BPM and Controls renderers).
    if (services.windowPort?.initialize) return;
    // Edit mode is the safe native baseline. Keep these calls independent so a
    // topmost failure cannot prevent pointer events from being restored.
    const apply = async () => {
      const failures: unknown[] = [];
      try {
        await services.windowPort?.setAlwaysOnTop?.(true);
      } catch (reason) {
        failures.push(reason);
      }
      try {
        await services.windowPort?.setInteractive?.(!settings.overlay.clickThrough);
      } catch (reason) {
        failures.push(reason);
      }
      if (failures.length) {
        const reason = failures[0];
        setError(
          reason instanceof Error ? reason.message : "No se pudo aplicar el modo de interacción",
        );
      }
    };
    void apply();
  }, [services.windowPort, settings.overlay.clickThrough]);

  useEffect(() => {
    const windowPort = services.windowPort;
    if (!windowPort?.loadLayout) return;
    let active = true;
    void resolvePrimaryMonitor(windowPort)
      .then((monitor) => windowPort.loadLayout!(monitor))
      .then(async (result) => {
        if (!active) return;
        setPanelStates(
          Object.fromEntries(
            panelIds.map((id) => [
              id,
              {
                visible: result.document.panels[id].visible,
                collapsed: result.document.panels[id].collapsed,
              },
            ]),
          ) as DistributedPanelStates,
        );
        setPanelMode(windowPort.getRecoveryState?.().mode ?? "edit");
        if (ownsWindowLifecycle && windowPort.initialize)
          await windowPort.initialize(result.document);
      })
      .catch((reason: unknown) => {
        if (active)
          setPanelActionError(
            `El diseño de los paneles no está disponible: ${reason instanceof Error ? reason.message : String(reason)}`,
          );
      });
    return () => {
      active = false;
    };
  }, [ownsWindowLifecycle, services.windowPort]);

  useEffect(() => {
    let active = true;
    setCatalog({ status: "loading" });
    const rawGhosts = services.provider.getRawGhosts
      ? services.provider.getRawGhosts(locale)
      : Promise.resolve<RawGhostRecord[]>([]);
    void Promise.all([
      services.provider.getEvidences(locale),
      services.provider.getGhosts(locale),
      rawGhosts,
      services.maps.getMaps(),
      services.wiki.getEntries(),
    ])
      .then(([evidences, ghosts, sourceGhosts, maps, wiki]) => {
        if (active)
          setCatalog({ status: "ready", evidences, ghosts, rawGhosts: sourceGhosts, maps, wiki });
      })
      .catch((reason: unknown) => {
        if (active)
          setCatalog({
            status: "error",
            message:
              reason instanceof Error ? reason.message : "No se pudieron cargar los datos locales",
          });
      });
    return () => {
      active = false;
    };
  }, [locale, services.maps, services.provider, services.wiki]);

  useEffect(() => {
    if (!layout) return;
    let active = true;
    void layout.read().then((saved) => {
      if (active && saved) setPosition(saved);
    });
    return () => {
      active = false;
    };
  }, [layout]);

  useEffect(() => {
    if (!dragOrigin) return;
    const onMove = (event: PointerEvent) =>
      setPosition({
        x: dragOrigin.x + event.clientX - dragOrigin.pointerX,
        y: dragOrigin.y + event.clientY - dragOrigin.pointerY,
      });
    const onUp = () => {
      if (layout) void layout.write(position);
      setDragOrigin(null);
    };
    globalThis.addEventListener("pointermove", onMove);
    globalThis.addEventListener("pointerup", onUp, { once: true });
    return () => {
      globalThis.removeEventListener("pointermove", onMove);
      globalThis.removeEventListener("pointerup", onUp);
    };
  }, [dragOrigin, layout, position]);

  const results = useMemo(() => {
    try {
      return services.candidateEngine.evaluate(candidateState);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falló la evaluación de candidatos");
      return [];
    }
  }, [candidateState, services.candidateEngine]);
  const filteredResults = useMemo(() => {
    const query = searchValue(search.trim());
    if (!query) return results;
    return results.filter(
      (result) =>
        searchValue(text(result.ghost.name, locale)).includes(query) ||
        searchValue(result.ghost.id).includes(query),
    );
  }, [locale, results, search]);
  const selectedEvidence = useMemo(
    () =>
      catalog.status === "ready"
        ? catalog.evidences
            .filter((item) => candidateState.evidence[item.id] === "confirmed")
            .map((item) => text(item.name, locale))
        : [],
    [catalog, candidateState.evidence],
  );
  const selectedGhostSpeed = useMemo(() => {
    const selected = results.find((result) => result.ghostId === selectedGhostId)?.ghost;
    return selected?.speed.base ?? 1.7;
  }, [results, selectedGhostId]);
  const evidenceById = useMemo(
    () =>
      catalog.status === "ready"
        ? new Map(catalog.evidences.map((evidence) => [evidence.id, evidence]))
        : new Map<string, Evidence>(),
    [catalog],
  );
  const ghostById = useMemo(
    () =>
      catalog.status === "ready"
        ? new Map(catalog.ghosts.map((ghost) => [ghost.id, ghost]))
        : new Map<string, Ghost>(),
    [catalog],
  );
  const rawGhostById = useMemo(
    () =>
      catalog.status === "ready"
        ? new Map(catalog.rawGhosts.map((ghost) => [slugify(ghost.ghost), ghost]))
        : new Map<string, RawGhostRecord>(),
    [catalog],
  );
  const wikiArticles = useMemo(
    () => (catalog.status === "ready" ? buildWikiArticles(catalog.wiki) : []),
    [catalog],
  );
  const openWiki = useCallback((key: string) => setWikiDialogKey(key), []);
  const previewGhostFootsteps = useCallback(
    (ghost: Ghost) => {
      setError(null);
      if (!settings.audio.muted && footstepLoop) {
        try {
          footstepLoop.play(
            Math.max(1, Math.round((ghost.speed.base / 1.7) * 120)),
            DEFAULT_FOOTSTEP_PREVIEW_DURATION_MS,
            settings.audio.volume,
          );
          return;
        } catch (reason) {
          setError(
            reason instanceof Error
              ? reason.message
              : createTranslator(locale)("audio.previewFailed"),
          );
        }
      }
      void ghostAudio
        .preview({ speedMetersPerSecond: ghost.speed.base, surface: settings.audio.footsteps })
        .catch((reason: unknown) =>
          setError(
            reason instanceof Error
              ? reason.message
              : createTranslator(locale)("audio.previewFailed"),
          ),
        );
    },
    [
      footstepLoop,
      ghostAudio,
      locale,
      settings.audio.footsteps,
      settings.audio.muted,
      settings.audio.volume,
    ],
  );

  const reset = useCallback(() => {
    setCandidateState((state) => {
      const clean = services.candidateEngine.reset(state);
      return { ...clean, difficulty: { ...clean.difficulty, zeroEvidence: false } };
    });
    setSelectedGhostId(null);
    setExpanded(new Set());
    setSearch("");
    setError(null);
  }, [services.candidateEngine]);
  const clearGhostFilters = useCallback(() => {
    setCandidateState((state) => services.candidateEngine.reset(state));
    setSelectedGhostId(null);
    setExpanded(new Set());
    setSearch("");
    setError(null);
  }, [services.candidateEngine]);
  const selectGhost = useCallback((ghostId: string) => {
    setSelectedGhostId((current) => (current === ghostId ? null : ghostId));
  }, []);
  const cycle = useCallback(
    (id: string) => {
      setCandidateState((state) =>
        services.candidateEngine.setEvidence(
          state,
          id,
          cycleEvidenceState(state.evidence[id] ?? "unknown"),
        ),
      );
    },
    [services.candidateEngine],
  );
  const addObservation = useCallback(
    (observation: CandidateObservation) => {
      try {
        setCandidateState((state) => services.candidateEngine.addObservation(state, observation));
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "No se pudo registrar la observación");
      }
    },
    [services.candidateEngine],
  );
  const removeObservation = useCallback(
    (index: number) => {
      try {
        setCandidateState((state) => services.candidateEngine.removeObservation(state, index));
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "No se pudo eliminar la observaciÃ³n");
      }
    },
    [services.candidateEngine],
  );
  const toggleZeroEvidence = useCallback(() => {
    setCandidateState((state) => {
      if (!state.difficulty.zeroEvidence) {
        return {
          ...state,
          difficulty: { ...state.difficulty, zeroEvidence: true },
        };
      }
      const clean = services.candidateEngine.reset(state);
      return { ...clean, difficulty: { ...clean.difficulty, zeroEvidence: false } };
    });
  }, [services.candidateEngine]);
  const startTimer = useCallback(
    (kind: TimerKind) => {
      try {
        if (settings.audio.timerAudio && !settings.audio.muted) timerCompletionSound.prepare();
        if (kind === "hunt") services.timers.startHunt();
        else if (kind === "incense") services.timers.startIncense();
        else services.timers.startCooldown();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "No se pudo iniciar el temporizador");
      }
    },
    [services.timers, settings.audio.muted, settings.audio.timerAudio, timerCompletionSound],
  );
  const toggleTimer = useCallback(
    (kind: TimerKind) => {
      try {
        const timer = services.timers.getTimer(kind);
        if (timer?.status === "running") services.timers.pause(kind);
        else if (timer?.status === "paused") services.timers.resume(kind);
        else startTimer(kind);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "No se pudo cambiar el temporizador");
      }
    },
    [services.timers, startTimer],
  );
  const stopTimer = useCallback(
    (kind: TimerKind) => {
      try {
        services.timers.stop(kind);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "No se pudo detener el temporizador");
      }
    },
    [services.timers],
  );
  const resetTimer = useCallback(
    (kind: TimerKind) => {
      try {
        if (!services.timers.getTimer(kind)) return;
        services.timers.reset(kind);
      } catch (reason) {
        setError(
          reason instanceof Error ? reason.message : "No se pudo restablecer el temporizador",
        );
      }
    },
    [services.timers],
  );
  const startBpm = useCallback(() => {
    void services.bpm
      .start("fixture")
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : "No se pudo iniciar el BPM"),
      );
  }, [services.bpm]);
  const tapBpm = useCallback(() => {
    try {
      services.bpm.tap();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Falló la marca de BPM");
    }
  }, [services.bpm]);
  const stopBpm = useCallback(() => {
    void services.bpm
      .stop()
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : "No se pudo detener el BPM"),
      );
  }, [services.bpm]);
  const resetBpm = useCallback(() => {
    services.bpm.reset();
  }, [services.bpm]);
  const dragStart = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      if (services.windowPort?.startDragging) {
        void services.windowPort
          .startDragging()
          .catch((reason: unknown) =>
            setError(reason instanceof Error ? reason.message : "No se pudo mover la ventana"),
          );
        return;
      }
      setDragOrigin({
        pointerX: event.clientX,
        pointerY: event.clientY,
        x: position.x,
        y: position.y,
      });
    },
    [position],
  );
  const resetLayout = useCallback(() => {
    setPosition(DEFAULT_POSITION);
    if (layout) void layout.clear();
    void services.windowPort?.resetPosition?.();
  }, [layout, services.windowPort]);
  const updateOpacity = useCallback(
    (value: number) => {
      setOpacity(value);
      persistSettings({
        ...settingsDocument,
        settings: {
          ...settingsDocument.settings,
          overlay: { ...settingsDocument.settings.overlay, opacity: value },
        },
      });
      void services.windowPort
        ?.setOpacity?.(value)
        .catch((reason: unknown) =>
          setError(reason instanceof Error ? reason.message : "No se pudo aplicar la opacidad"),
        );
    },
    [persistSettings, services.windowPort, settingsDocument],
  );
  const updateScale = useCallback(
    (value: number) => {
      setScale(value);
      persistSettings({
        ...settingsDocument,
        settings: {
          ...settingsDocument.settings,
          overlay: { ...settingsDocument.settings.overlay, scale: value },
        },
      });
    },
    [persistSettings, settingsDocument],
  );
  const resetSettings = useCallback(() => {
    const defaults = settingsStore.reset();
    setSettingsDocument(defaults);
    setError(null);
  }, [settingsStore]);
  const setInteractiveMode = useCallback(
    (interactive: boolean) => {
      void (async () => {
        const failures: unknown[] = [];
        const nextMode: OverlayMode = interactive ? "edit" : "gameplay";
        try {
          // Reassert topmost whenever Edit mode is requested, including rescue.
          await services.windowPort?.setAlwaysOnTop?.(true);
        } catch (reason) {
          failures.push(reason);
        }
        try {
          if (services.windowPort?.setMode) await services.windowPort.setMode(nextMode);
          else await services.windowPort?.setInteractive?.(interactive);
        } catch (reason) {
          failures.push(reason);
        }
        if (failures.length) {
          const reason = failures[0];
          setPanelActionError(
            reason instanceof Error
              ? reason.message
              : "No se pudo aplicar el modo nativo de los paneles",
          );
          setError(
            reason instanceof Error ? reason.message : "No se pudo aplicar el modo de interacción",
          );
          return;
        }
        setPanelMode(nextMode);
        setPanelActionError(null);
        try {
          persistSettings({
            ...settingsDocument,
            settings: {
              ...settingsDocument.settings,
              overlay: { ...settingsDocument.settings.overlay, clickThrough: !interactive },
            },
          });
        } catch (reason) {
          setError(
            reason instanceof Error ? reason.message : "No se pudo aplicar el modo de interacción",
          );
        }
      })();
    },
    [persistSettings, services.windowPort, settingsDocument],
  );

  const panelError = useCallback((reason: unknown, fallback: string) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    setPanelActionError(`${fallback}: ${message}`);
  }, []);
  const persistPanelLayout = useCallback(async () => {
    const current = services.windowPort?.getLayout?.();
    if (current && services.windowPort?.persistLayout) {
      await services.windowPort.persistLayout(current);
    }
  }, [services.windowPort]);
  const panelFocus = useCallback(
    (id: PanelId) => {
      if (panelMode !== "edit" || !services.windowPort?.focusPanel) return;
      void services.windowPort
        .focusPanel(id)
        .catch((reason: unknown) => panelError(reason, `No se pudo enfocar el panel ${id}`));
    },
    [panelError, panelMode, services.windowPort],
  );
  const panelResizeToHeight = useCallback(
    (id: PanelId, requestedHeight: number) => {
      const port = services.windowPort;
      if (!port?.resizePanelVertically) {
        panelError(
          new Error("El cambio de altura nativo no está disponible"),
          "No se pudo cambiar la altura del panel",
        );
        return Promise.resolve();
      }
      return port
        .resizePanelVertically(id, normalizeResizeDimension(requestedHeight))
        .catch((reason: unknown) =>
          panelError(reason, `No se pudo cambiar la altura del panel ${id}`),
        );
    },
    [panelError, services.windowPort],
  );
  const panelResizeToBounds = useCallback(
    (id: PanelId, width: number, height: number) => {
      const port = services.windowPort;
      if (panelSupportsBothAxisResize(id) && port?.resizePanel) {
        return port
          .resizePanel(
            id,
            normalizeResizeDimension(width),
            normalizeResizeDimension(height),
          )
          .catch((reason: unknown) =>
            panelError(reason, `No se pudo cambiar el tamaño del panel ${id}`),
          );
      }
      return panelResizeToHeight(id, height);
    },
    [panelError, panelResizeToHeight, services.windowPort],
  );
  const panelResizeStart = useCallback(
    (id: PanelId, event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || panelMode !== "edit") return;
      event.preventDefault();
      const port = services.windowPort;
      if (
        panelSupportsBothAxisResize(id)
          ? !port?.resizePanel && !port?.resizePanelVertically
          : !port?.resizePanelVertically
      ) {
        panelError(
          new Error("El cambio de altura nativo no está disponible"),
          "No se pudo cambiar el tamaño del panel",
        );
        return;
      }
      if (!port) return;
      const bounds = port.getLayout?.()?.panels[id].bounds;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setResizeOrigin({
        id,
        pointerId: event.pointerId,
        pointerX: event.clientX,
        pointerY: event.clientY,
        width: bounds?.width ?? 400,
        height: bounds?.height ?? 200,
      });
    },
    [panelError, panelMode, services.windowPort],
  );
  const panelDrag = useCallback(
    (id: PanelId, event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || panelMode !== "edit") return;
      event.preventDefault();
      if (!services.windowPort?.startPanelDragging) {
        panelError(
          new Error("El arrastre nativo del panel no está disponible"),
          "No se pudo mover el panel",
        );
        return;
      }
      void services.windowPort
        .startPanelDragging(id)
        .catch((reason: unknown) => panelError(reason, `No se pudo mover el panel ${id}`));
    },
    [panelError, panelMode, services.windowPort],
  );
  const panelResize = useCallback(
    (id: PanelId, delta: number, axis: "x" | "y" = "y") => {
      const port = services.windowPort;
      const current = port?.getLayout?.()?.panels[id].bounds;
      const width = current?.width ?? 400;
      const height = current?.height ?? 200;
      void panelResizeToBounds(
        id,
        panelSupportsBothAxisResize(id) && axis === "x" ? width + delta : width,
        panelSupportsBothAxisResize(id) && axis === "x" ? height : height + delta,
      );
    },
    [panelResizeToBounds, services.windowPort],
  );
  useEffect(() => {
    if (!resizeOrigin) return;
    let pendingBounds: { width: number; height: number } | null = null;
    let requestInFlight = false;
    let ended = false;
    let disposed = false;

    const flushResize = async () => {
      if (requestInFlight) return;
      requestInFlight = true;
      try {
        while (!disposed && pendingBounds !== null) {
          const nextBounds = pendingBounds;
          pendingBounds = null;
          await panelResizeToBounds(resizeOrigin.id, nextBounds.width, nextBounds.height);
        }
      } finally {
        requestInFlight = false;
        if (ended && pendingBounds === null) setResizeOrigin(null);
        else if (!disposed && pendingBounds !== null) void flushResize();
      }
    };
    const requestResize = (event: PointerEvent) => {
      if (event.pointerId !== resizeOrigin.pointerId) return;
      pendingBounds = {
        width: panelSupportsBothAxisResize(resizeOrigin.id)
          ? resizeOrigin.width + event.clientX - resizeOrigin.pointerX
          : resizeOrigin.width,
        height: resizeOrigin.height + event.clientY - resizeOrigin.pointerY,
      };
      void flushResize();
    };
    const finishResize = (event: PointerEvent) => {
      if (event.pointerId !== resizeOrigin.pointerId) return;
      requestResize(event);
      ended = true;
      if (!requestInFlight && pendingBounds === null) setResizeOrigin(null);
    };

    globalThis.addEventListener("pointermove", requestResize);
    globalThis.addEventListener("pointerup", finishResize, { once: true });
    globalThis.addEventListener("pointercancel", finishResize, { once: true });
    return () => {
      disposed = true;
      globalThis.removeEventListener("pointermove", requestResize);
      globalThis.removeEventListener("pointerup", finishResize);
      globalThis.removeEventListener("pointercancel", finishResize);
    };
  }, [panelResizeToBounds, resizeOrigin]);
  const panelCollapse = useCallback(
    (id: PanelId) => {
      const collapsed = !panelStates[id].collapsed;
      void (async () => {
        try {
          await services.windowPort?.setPanelCollapsed?.(id, collapsed);
          await persistPanelLayout();
          setPanelStates((current) => ({ ...current, [id]: { ...current[id], collapsed } }));
          setPanelActionError(null);
        } catch (reason) {
          panelError(reason, `No se pudo ${collapsed ? "contraer" : "expandir"} el panel ${id}`);
        }
      })();
    },
    [panelError, panelStates, persistPanelLayout, services.windowPort],
  );
  const panelVisibility = useCallback(
    (id: PanelId, visible: boolean) => {
      void (async () => {
        try {
          await services.windowPort?.setPanelVisible?.(id, visible);
          await persistPanelLayout();
          setPanelStates((current) => ({ ...current, [id]: { ...current[id], visible } }));
          setPanelActionError(null);
        } catch (reason) {
          panelError(reason, `No se pudo ${visible ? "mostrar" : "ocultar"} el panel ${id}`);
        }
      })();
    },
    [panelError, persistPanelLayout, services.windowPort],
  );
  useEffect(() => {
    const subscribe = services.runtimeShortcut;
    if (!panelId || !subscribe) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const onShortcut = (action: HotkeyAction) => {
      if (!active) return;
      if (action === panelHideShortcutActions[panelId]) {
        panelVisibility(panelId, !panelStates[panelId].visible);
        return;
      }
      if (panelId === "bpm") {
        if (action === "start-bpm") startBpm();
        else if (action === "bpm-tap") tapBpm();
        else if (action === "stop-bpm") stopBpm();
        else if (action === "reset-bpm") resetBpm();
        return;
      }
      const timerKind =
        panelId === "timer-hunt"
          ? "hunt"
          : panelId === "timer-incense"
            ? "incense"
            : panelId === "timer-cooldown"
              ? "cooldown"
              : null;
      if (!timerKind) return;
      if (
        (timerKind === "hunt" && action === "toggle-hunt") ||
        (timerKind === "incense" && action === "toggle-incense") ||
        (timerKind === "cooldown" && action === "toggle-cooldown")
      ) {
        toggleTimer(timerKind);
      } else if (
        (timerKind === "hunt" && action === "reset-hunt") ||
        (timerKind === "incense" && action === "reset-incense") ||
        (timerKind === "cooldown" && action === "reset-cooldown")
      ) {
        resetTimer(timerKind);
      }
    };
    void subscribe(onShortcut)
      .then((cleanup) => {
        if (active) unsubscribe = cleanup;
        else cleanup();
      })
      .catch((reason: unknown) => {
        if (active)
          setPanelActionError(`Los atajos de teclado no están disponibles: ${String(reason)}`);
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [
    panelId,
    panelStates,
    panelVisibility,
    resetBpm,
    resetTimer,
    services.runtimeShortcut,
    startBpm,
    stopBpm,
    toggleTimer,
    tapBpm,
  ]);
  const panelRescue = useCallback(() => {
    void (async () => {
      try {
        if (services.windowPort?.rescueInteraction) await services.windowPort.rescueInteraction();
        else await services.windowPort?.setInteractive?.(true);
        setPanelMode("edit");
        setPanelActionError(null);
      } catch (reason) {
        panelError(reason, "Falló el rescate de interacción; usa Ctrl+Shift+I o el foco nativo");
      }
    })();
  }, [panelError, services.windowPort]);

  useEffect(() => {
    if (!services.interactionRescueStatus) return;
    void services.interactionRescueStatus().catch((reason: unknown) => {
      // The shortcut is optional. Keep the app interactive and explain the
      // visible/manual recovery path when native registration is unavailable.
      // Native panel controllers already establish this baseline during their
      // all-panels initialization; a second fan-out here would race startup.
      if (!services.windowPort?.initialize) {
        void Promise.all([
          services.windowPort?.setAlwaysOnTop?.(true),
          services.windowPort?.setInteractive?.(true),
        ]).catch(() => undefined);
      }
      setError(
        `No se pudo registrar el atajo de rescate Ctrl+Shift+I. La aplicación seguirá en modo edición: usa el botón «Modo superposición» para alternar y «Escape» cuando la ventana tenga el foco. Detalle: ${reason instanceof Error ? reason.message : String(reason)}`,
      );
    });
  }, [services.interactionRescueStatus, services.windowPort]);

  useEffect(() => {
    if (!services.interactionRescue) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void services
      .interactionRescue(() => {
        if (!active) return;
        // The native rescue action restores pointer events and publishes the
        // authoritative mode snapshot. Only the legacy single-window seam
        // needs the renderer-side fallback call; distributed panels must not
        // fan out duplicate native rescue operations.
        if (!services.windowPort?.setMode && services.windowPort?.setInteractive) {
          void services.windowPort.setInteractive(true);
        }
        setPanelMode("edit");
        if (initialViewMode !== "panels") setViewMode("compact");
      })
      .then((cleanup) => {
        if (active) unsubscribe = cleanup;
        else cleanup();
      })
      .catch((reason: unknown) => {
        if (active)
          setError(
            reason instanceof Error
              ? reason.message
              : "No se pudo activar el rescate de interacción",
          );
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [initialViewMode, services.interactionRescue, services.windowPort]);

  useEffect(() => {
    if (!services.altInteraction || !services.windowPort?.setMode) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const onAltInteraction = (pressed: boolean) => {
      if (!active || !pressed) return;
      const mode = services.windowPort?.getRecoveryState?.().mode ?? panelModeRef.current;
      void services.windowPort!.setMode!(mode === "edit" ? "gameplay" : "edit").catch(
        () => undefined,
      );
    };
    void services.altInteraction(onAltInteraction).then((cleanup) => {
      if (active) unsubscribe = cleanup;
      else cleanup();
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [services.altInteraction, services.windowPort]);

  useEffect(() => {
    // The native controller handles Alt globally for the distributed windows.
    // Keep the same Alt-toggle behavior for the legacy single-window renderer,
    // which can receive keyboard events while focused.
    if (services.windowPort?.setMode) return;
    const isEditableTarget = (target: EventTarget | null): boolean => {
      const element = target as HTMLElement | null;
      return Boolean(
        element?.isContentEditable ||
        element?.tagName === "INPUT" ||
        element?.tagName === "TEXTAREA" ||
        element?.tagName === "SELECT",
      );
    };
    const onAltDown = (event: KeyboardEvent) => {
      if (event.key !== "Alt" || event.defaultPrevented || isEditableTarget(event.target)) return;
      if (altInteractionActive.current) return;
      altInteractionActive.current = true;
      event.preventDefault();
      const mode = services.windowPort?.getRecoveryState?.().mode ?? panelModeRef.current;
      setInteractiveMode(mode !== "edit");
    };
    const onAltUp = (event: KeyboardEvent) => {
      if (event.key !== "Alt" || !altInteractionActive.current) return;
      altInteractionActive.current = false;
    };
    globalThis.addEventListener("keydown", onAltDown);
    globalThis.addEventListener("keyup", onAltUp);
    return () => {
      globalThis.removeEventListener("keydown", onAltDown);
      globalThis.removeEventListener("keyup", onAltUp);
      altInteractionActive.current = false;
    };
  }, [services.windowPort, setInteractiveMode]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      // A renderer that already handled this event owns it. This matters for
      // test hosts that mount multiple renderers in one document and mirrors
      // the focused-window ownership of the native distributed panels.
      if (event.defaultPrevented) return;
      if (
        target?.isContentEditable ||
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT"
      )
        return;
      if (event.key === "Escape") {
        // Native P7 state is authoritative when available. Escape may only
        // settle transient local UI in Edit; it never fans out mode changes.
        const mode = services.windowPort?.getRecoveryState?.().mode ?? panelMode;
        const action = resolveEscapeAction({
          mode,
          dragActive: dragOrigin !== null,
          panelErrorVisible: panelActionError !== null,
          selectedGhost: selectedGhostId !== null,
          expandedCount: expanded.size,
          searchActive: search.trim().length > 0,
        });
        switch (action) {
          case "cancel-drag":
            event.preventDefault();
            setDragOrigin(null);
            return;
          case "dismiss-panel-error":
            event.preventDefault();
            setPanelActionError(null);
            return;
          case "clear-selection":
            event.preventDefault();
            setSelectedGhostId(null);
            return;
          case "collapse-details":
            event.preventDefault();
            setExpanded(new Set());
            return;
          case "clear-search":
            event.preventDefault();
            setSearch("");
            return;
          case "ignore":
            return;
        }
      }
      if (event.key === "j" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setPanel("journal");
        setViewMode("full");
      }
      if (event.key === "h" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setPanel("hud");
      }
      if (event.key === "r" && !event.metaKey && !event.ctrlKey && event.shiftKey) {
        event.preventDefault();
        reset();
      }
    };
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, [
    dragOrigin,
    expanded,
    panelActionError,
    panelMode,
    reset,
    search,
    selectedGhostId,
    services.windowPort,
  ]);

  const compactInvestigation =
    catalog.status === "ready" ? (
      <CompactInvestigationPane
        evidences={catalog.evidences}
        ghosts={catalog.ghosts}
        rawGhosts={catalog.rawGhosts}
        candidateState={candidateState}
        candidateResults={filteredResults.filter((result) => result.compatible)}
        candidateCount={results.filter((result) => result.compatible).length}
        locale={locale}
        search={search}
        expanded={expanded}
        selectedGhostId={selectedGhostId}
        wikiArticles={wikiArticles}
        onOpenWiki={openWiki}
        onSearch={setSearch}
        onClearFilters={clearGhostFilters}
        onCycle={cycle}
        onPreviewFootsteps={previewGhostFootsteps}
        onSelect={selectGhost}
      />
    ) : undefined;
  const hud = (
    <HudPanel
      candidateCount={results.filter((result) => result.compatible).length}
      selectedEvidence={selectedEvidence}
      locale={locale}
      investigation={viewMode === "compact" ? compactInvestigation : undefined}
      timerState={timerState}
      bpmState={bpmState}
      onTimerToggle={toggleTimer}
      onTimerStop={stopTimer}
      onTimerReset={resetTimer}
      onToggleInteractive={() => setInteractiveMode(!settings.overlay.clickThrough)}
      interactive={!settings.overlay.clickThrough}
      onBpmStart={startBpm}
      onBpmTap={tapBpm}
      onBpmStop={stopBpm}
      position={position}
      opacity={opacity}
      scale={scale}
      onOpacityChange={updateOpacity}
      onScaleChange={updateScale}
      onDragStart={dragStart}
    />
  );
  return (
    <main
      className={`overlay-app mode-${viewMode} theme-${settings.theme}`}
      aria-labelledby="app-title"
    >
      {viewMode === "full" ? (
        <header className="app-header">
          <div>
            <p className="eyebrow">{t("app.eyebrow")}</p>
            <h1 id="app-title">Phasmo Overlay</h1>
            <p className="foundation-status">{t("app.ready")}</p>
          </div>
          <div className="app-actions">
            <button
              type="button"
              onClick={() => setViewMode(viewMode === "full" ? "compact" : "full")}
            >
              {viewMode === "full" ? t("app.compactHud") : t("app.fullJournal")}
            </button>
            <button type="button" onClick={reset} aria-label={t("app.resetInvestigation")}>
              {t("app.reset")}
            </button>
          </div>
        </header>
      ) : null}
      {error ? (
        <div className="error-banner" role="alert">
          <strong>{t("app.attention")}</strong>
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label={t("app.dismiss")}>
            {t("app.dismiss")}
          </button>
        </div>
      ) : null}
      {panelActionError ? (
        <div className="error-banner panel-action-error" role="alert" aria-live="assertive">
          <strong>La interacción con los paneles requiere atención</strong>
          <span>{panelActionError}</span>
          <button
            type="button"
            onClick={() => setPanelActionError(null)}
            aria-label="Cerrar error del panel"
          >
            Cerrar
          </button>
        </div>
      ) : null}
      {catalog.status === "loading" ? (
        <div className="loading-state" role="status" aria-live="polite">
          Cargando datos locales de investigación…
        </div>
      ) : null}
      {catalog.status === "loading" && viewMode === "panels" && panelId && panelLoadingTitle ? (
        <PanelFrame
          id={panelId}
          title={panelLoadingTitle}
          state={panelStates[panelId]}
          onCollapse={panelCollapse}
          onHide={(id) => panelVisibility(id, false)}
          onFocus={panelFocus}
          onDrag={panelDrag}
          onResizeStart={panelResizeStart}
          onResize={panelResize}
          resizeMode={panelResizeModes[panelId]}
        >
          <div className="loading-state" role="status" aria-live="polite">
            Cargandoâ€¦
          </div>
        </PanelFrame>
      ) : null}
      {catalog.status === "error" ? (
        <div className="empty-state" role="alert">
          <h2>Datos locales no disponibles</h2>
          <p>{catalog.message}</p>
          <button type="button" onClick={() => globalThis.location.reload()}>
            {t("app.retry")}
          </button>
        </div>
      ) : null}
      {catalog.status === "ready" ? (
        <>
          {viewMode === "panels" ? (
            <DistributedPanels
              activePanel={panelId}
              catalog={catalog}
              candidateState={candidateState}
              candidateResults={filteredResults.filter((result) => result.compatible)}
              candidateCount={results.filter((result) => result.compatible).length}
              locale={locale}
              search={search}
              expanded={expanded}
              selectedGhostId={selectedGhostId}
              wikiArticles={wikiArticles}
              onOpenWiki={openWiki}
              timerState={timerState}
              bpmState={bpmState}
              settingsDocument={settingsDocument}
              panelStates={panelStates}
              mode={panelMode}
              interactionMessage={
                panelActionError ??
                (panelMode === "edit"
                  ? "Modo edición: los controles de los paneles están activos."
                  : "Modo de juego: el contenido de los paneles permite hacer clic a través de él.")
              }
              onSearch={setSearch}
              onClearFilters={clearGhostFilters}
              onCycle={cycle}
              onPreviewFootsteps={previewGhostFootsteps}
              onSelect={selectGhost}
              onObservation={addObservation}
              onRemoveObservation={removeObservation}
              onToggleZeroEvidence={toggleZeroEvidence}
              onTimerToggle={toggleTimer}
              onTimerStop={stopTimer}
              onTimerReset={resetTimer}
              onBpmStart={startBpm}
              onBpmTap={tapBpm}
              onBpmStop={stopBpm}
              onModeToggle={() => setInteractiveMode(panelMode !== "edit")}
              onCollapse={(id) => panelCollapse(id)}
              onHide={(id) => panelVisibility(id, false)}
              onShow={(id) => panelVisibility(id, true)}
              onFocus={panelFocus}
              onDrag={panelDrag}
              onResizeStart={panelResizeStart}
              onResize={panelResize}
              onReset={reset}
              onSettingsChange={persistSettings}
              onResetSettings={() => {
                void (async () => {
                  try {
                    if (services.windowPort?.resetLayout) {
                      const monitor = await resolvePrimaryMonitor(services.windowPort);
                      await services.windowPort.resetLayout(monitor);
                    }
                    setPanelStates(distributedPanelDefaults);
                    setPanelActionError(null);
                  } catch (reason) {
                    panelError(reason, "No se pudo restablecer el diseño de los paneles");
                  }
                })();
              }}
              onRescue={panelRescue}
            />
          ) : null}
          {viewMode === "full" ? (
            <nav className="panel-tabs" aria-label={t("nav.label")}>
              <button
                type="button"
                className={panel === "journal" ? "active" : ""}
                aria-current={panel === "journal" ? "page" : undefined}
                onClick={() => {
                  setPanel("journal");
                  setViewMode("full");
                }}
              >
                {t("nav.journal")}
              </button>
              <button
                type="button"
                className={panel === "hud" ? "active" : ""}
                aria-current={panel === "hud" ? "page" : undefined}
                onClick={() => setPanel("hud")}
              >
                {t("nav.hud")}
              </button>
              <button
                type="button"
                className={panel === "maps" ? "active" : ""}
                aria-current={panel === "maps" ? "page" : undefined}
                onClick={() => setPanel("maps")}
              >
                {t("nav.maps")}
              </button>
              <button
                type="button"
                className={panel === "settings" ? "active" : ""}
                aria-current={panel === "settings" ? "page" : undefined}
                onClick={() => {
                  setPanel("settings");
                  setViewMode("full");
                }}
              >
                {t("nav.settings")}
              </button>
            </nav>
          ) : null}
          {viewMode !== "panels" && (viewMode === "compact" || panel === "hud") ? (
            <div className="hud-stage">{hud}</div>
          ) : null}
          {viewMode === "full" && panel === "journal" ? (
            <div className="journal-layout">
              <aside>
                <label className="search-field evidence-search">
                  Buscar fantasmas
                  <input
                    type="search"
                    placeholder={t("journal.searchPlaceholder")}
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>
                <button type="button" className="filter-clear-button" onClick={clearGhostFilters}>
                  Limpiar filtros
                </button>
                <EvidencePanel
                  evidences={catalog.evidences}
                  state={candidateState}
                  onCycle={cycle}
                  locale={locale}
                  wikiArticles={wikiArticles}
                  onOpenWiki={openWiki}
                />
                <button
                  type="button"
                  className={`zero-toggle ${candidateState.difficulty.zeroEvidence ? "active" : ""}`}
                  aria-pressed={candidateState.difficulty.zeroEvidence}
                  onClick={toggleZeroEvidence}
                >
                  {candidateState.difficulty.zeroEvidence ? t("zero.exit") : t("zero.enter")}
                </button>
              </aside>
              <section className="journal-content" aria-labelledby="journal-title">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">{t("journal.eyebrow")}</p>
                    <h2 id="journal-title">{t("journal.title")}</h2>
                  </div>
                  <strong className="candidate-count" aria-live="polite">
                    {results.filter((result) => result.compatible).length} restantes
                  </strong>
                </div>
                <div className="journal-tools">
                  <div className="bulk-actions">
                    <button type="button" onClick={reset}>
                      Restablecer evidencias
                    </button>
                  </div>
                </div>
                {candidateState.difficulty.zeroEvidence ? (
                  <ZeroEvidencePanel
                    state={candidateState}
                    ghosts={catalog.ghosts}
                    locale={locale}
                    onObservation={addObservation}
                    onRemoveObservation={removeObservation}
                  />
                ) : null}
                <div className="ghost-list">
                  {filteredResults.length ? (
                    filteredResults.map((result) => (
                      <GhostCard
                        key={result.ghostId}
                        result={result}
                        showInfo
                        localizedGhost={ghostById.get(result.ghostId)}
                        sourceGhost={rawGhostById.get(result.ghostId)}
                        evidenceById={evidenceById}
                        expanded={expanded.has(result.ghostId)}
                        selected={selectedGhostId === result.ghostId}
                        locale={locale}
                        wikiArticles={wikiArticles}
                        onOpenWiki={openWiki}
                        onPreviewFootsteps={previewGhostFootsteps}
                        onSelect={selectGhost}
                      />
                    ))
                  ) : (
                    <div className="empty-state">
                      <h3>Sin candidatos</h3>
                      <p>
                        Restablece las evidencias o elimina una restricción para recuperar los
                        candidatos.
                      </p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          ) : null}
          {viewMode === "full" && panel === "maps" ? (
            <RawMapPanel maps={catalog.maps} wikiArticles={wikiArticles} onOpenWiki={openWiki} />
          ) : null}
          {viewMode === "full" && panel === "settings" ? (
            <SettingsPanel
              document={settingsDocument}
              onChange={persistSettings}
              onReset={resetSettings}
              ghostAudio={ghostAudio}
              {...(footstepLoop ? { footstepLoop } : {})}
              previewSpeed={selectedGhostSpeed}
            />
          ) : null}
          {viewMode === "full" && panel === "journal" ? (
            <div className="journal-hud">
              {hud}
              <button type="button" className="reset-layout" onClick={resetLayout}>
                Restablecer diseño
              </button>
            </div>
          ) : null}
        </>
      ) : null}
      {wikiDialogKey && wikiArticles.length ? (
        <WikiGuideDialog
          articles={wikiArticles}
          selectedKey={wikiDialogKey}
          onClose={() => setWikiDialogKey(null)}
          onSelect={setWikiDialogKey}
        />
      ) : null}
    </main>
  );
}
