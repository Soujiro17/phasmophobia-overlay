import { useCallback, useEffect, useMemo, useState } from "react";
import { type BpmAudioSession, type AudioSessionSnapshot } from "@phasmo/bpm";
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
  type Evidence,
  type EvidenceState,
  type Ghost,
  type Map as DomainMap,
  type Locale,
} from "@phasmo/domain";
import { type PhasmoDataProvider } from "@phasmo/data";
import { type OfflineMapService } from "@phasmo/maps";
import {
  type TimerEngine,
  type TimerEngineSnapshot,
  type TimerKind,
  type TimerSnapshot,
} from "@phasmo/timers";
import { createTranslator, formatDecimal, getLocaleDirection } from "@phasmo/i18n";
import { SettingsStore, type AccessibilitySettings, type SettingsDocument } from "@phasmo/settings";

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
export type InteractionRescueStatusCheck = () => Promise<void>;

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
  maps: OfflineMapService;
  windowPort?: OverlayWindowPort;
  interactionRescue?: InteractionRescueSubscription;
  interactionRescueStatus?: InteractionRescueStatusCheck;
  layout?: LayoutPersistence;
  settings?: SettingsStore;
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
  | { status: "ready"; evidences: Evidence[]; ghosts: Ghost[]; maps: DomainMap[] }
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
  timers: { visible: true, collapsed: false },
  bpm: { visible: true, collapsed: false },
  controls: { visible: true, collapsed: false },
};

const DEFAULT_POSITION: LayoutPosition = { x: 0, y: 0 };
const STORAGE_KEY = "phasmo-overlay.layout.v1";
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
const stateLabel: Record<EvidenceState, string> = {
  unknown: "Unknown",
  confirmed: "Confirmed",
  rejected: "Rejected",
};
const statusLabel: Record<CandidateResult["status"], string> = {
  candidate: "Candidate",
  confirmed: "Confirmed",
  eliminated: "Eliminated",
};
const observationLabel: Record<CandidateObservation["kind"], string> = {
  speed: "Speed",
  "hunt-sanity": "Hunt sanity",
  los: "Line-of-sight acceleration",
  "no-los": "No line-of-sight acceleration",
  behavior: "Behavior",
  "confirmation-test": "Confirmation test",
  "elimination-test": "Elimination test",
};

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

function TimerCard({
  kind,
  timer,
  onStart,
  onStop,
  onReset,
}: {
  kind: TimerKind;
  timer: TimerSnapshot | undefined;
  onStart: () => void;
  onStop: () => void;
  onReset: () => void;
}) {
  const title = kind === "incense" ? "Incense" : kind === "cooldown" ? "Cooldown" : "Hunt";
  return (
    <article className={`timer-card timer-${kind}`} aria-label={`${title} timer`}>
      <div className="timer-card__heading">
        <h3>{title}</h3>
        <span className="timer-status">{timer?.status ?? "idle"}</span>
      </div>
      <strong className="timer-value">{formatDuration(timer?.remainingMs ?? 0)}</strong>
      <small className="timer-elapsed">Elapsed {formatDuration(timer?.elapsedMs ?? 0)}</small>
      <div className="timer-card__actions">
        <button
          type="button"
          aria-label={`Start ${title}`}
          onClick={onStart}
          disabled={timer?.status === "running"}
        >
          Start
        </button>
        <button
          type="button"
          aria-label={`Stop ${title}`}
          onClick={onStop}
          disabled={!timer || timer.status === "idle"}
        >
          Stop
        </button>
        <button
          type="button"
          aria-label={`Reset ${title}`}
          onClick={onReset}
          disabled={!timer || timer.status === "idle"}
        >
          Reset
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
  onTimerStart,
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
  onTimerStart: (kind: TimerKind) => void;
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
      aria-label="Compact HUD"
      style={{ transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`, opacity }}
    >
      <header className="hud-panel__header">
        <div>
          <p className="eyebrow">Live investigation</p>
          <h2>Compact HUD</h2>
        </div>
        <div className="hud-panel__actions">
          <span className="escape-hint">Esc: edit mode</span>
          <button type="button" onClick={onToggleInteractive}>
            {interactive ? "Overlay mode" : "Edit mode"}
          </button>
        </div>
      </header>
      <button
        type="button"
        className="drag-handle"
        aria-label="Move overlay window"
        onPointerDown={onDragStart}
      >
        <span aria-hidden="true">⋮⋮</span> Drag to move
      </button>
      <div className="hud-metrics" aria-label="Investigation summary">
        <div>
          <span>Candidates</span>
          <strong className="hud-metric-value" aria-live="polite">
            {candidateCount}
          </strong>
        </div>
        <div>
          <span>Evidence</span>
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
      <div className="hud-evidence" aria-label="Selected evidences">
        {selectedEvidence.length ? (
          selectedEvidence.map((value) => <span key={value}>{value}</span>)
        ) : (
          <span>No evidence selected</span>
        )}
      </div>
      <div className="timer-grid">
        <TimerCard
          kind="hunt"
          timer={timers.get("hunt")}
          onStart={() => onTimerStart("hunt")}
          onStop={() => onTimerStop("hunt")}
          onReset={() => onTimerReset("hunt")}
        />
        <TimerCard
          kind="incense"
          timer={timers.get("incense")}
          onStart={() => onTimerStart("incense")}
          onStop={() => onTimerStop("incense")}
          onReset={() => onTimerReset("incense")}
        />
        <TimerCard
          kind="cooldown"
          timer={timers.get("cooldown")}
          onStart={() => onTimerStart("cooldown")}
          onStop={() => onTimerStop("cooldown")}
          onReset={() => onTimerReset("cooldown")}
        />
      </div>
      <div className="hud-controls">
        <button type="button" onClick={onBpmStart} disabled={bpmState.state === "running"}>
          Start BPM
        </button>
        <button type="button" onClick={onBpmTap} disabled={bpmState.state !== "running"}>
          Tap BPM
        </button>
        <button type="button" onClick={onBpmStop} disabled={bpmState.state !== "running"}>
          Stop BPM
        </button>
      </div>
      <details className="panel-adjustments">
        <summary>Panel display</summary>
        <label>
          Opacity{" "}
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
          Scale{" "}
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
  candidateState,
  candidateResults,
  candidateCount,
  locale,
  search,
  expanded,
  selectedGhostId,
  onSearch,
  onCycle,
  onToggle,
  onSelect,
}: {
  evidences: Evidence[];
  ghosts: Ghost[];
  candidateState: CandidateEngineState;
  candidateResults: CandidateResult[];
  candidateCount: number;
  locale: Locale;
  search: string;
  expanded: Set<string>;
  selectedGhostId: string | null;
  onSearch: (value: string) => void;
  onCycle: (id: string) => void;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
}) {
  const ghostsById = useMemo(() => new Map(ghosts.map((ghost) => [ghost.id, ghost])), [ghosts]);
  return (
    <section className="compact-investigation" aria-label="Investigation tools">
      <details open>
        <summary>
          <span className="compact-summary-label">Investigation filters and candidates</span>
          <span>{candidateCount} remaining</span>
        </summary>
        <EvidencePanel
          evidences={evidences}
          state={candidateState}
          onCycle={onCycle}
          locale={locale}
        />
        <section className="compact-candidates" aria-labelledby="compact-candidates-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Local catalog</p>
              <h3 id="compact-candidates-title">Candidates</h3>
            </div>
            <strong className="candidate-count" aria-live="polite">
              {candidateCount} remaining
            </strong>
          </div>
          <label className="compact-search">
            Filter ghosts
            <input
              type="search"
              aria-label="Filter ghosts"
              placeholder="Name or ID"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
            />
          </label>
          <div className="ghost-list">
            {candidateResults.length ? (
              candidateResults.map((result) => (
                <GhostCard
                  key={result.ghostId}
                  result={result}
                  localizedGhost={ghostsById.get(result.ghostId)}
                  expanded={expanded.has(result.ghostId)}
                  selected={selectedGhostId === result.ghostId}
                  locale={locale}
                  onToggle={() => onToggle(result.ghostId)}
                  onSelect={() => onSelect(result.ghostId)}
                />
              ))
            ) : (
              <div className="empty-state">
                <h3>No candidates</h3>
                <p>Reset evidence or remove a restriction to restore candidates.</p>
              </div>
            )}
          </div>
        </section>
      </details>
    </section>
  );
}

function EvidencePanel({
  evidences,
  state,
  onCycle,
  locale,
}: {
  evidences: Evidence[];
  state: CandidateEngineState;
  onCycle: (id: string) => void;
  locale: Locale;
}) {
  const t = createTranslator(locale);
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
          return (
            <button
              key={evidence.id}
              type="button"
              className={`evidence-button evidence-${current}`}
              aria-pressed={current === "confirmed"}
              aria-label={`${text(evidence.name, locale)}: ${
                current === "unknown"
                  ? t("evidence.unknown")
                  : current === "confirmed"
                    ? t("evidence.confirmedState")
                    : t("evidence.rejected")
              }`}
              onClick={() => onCycle(evidence.id)}
            >
              <span className="evidence-icon" aria-hidden="true">
                {current === "confirmed" ? "✓" : current === "rejected" ? "×" : "?"}
              </span>
              <span>
                <strong>{text(evidence.name, locale)}</strong>
                <small>
                  {stateLabel[current]} · {evidence.kind}
                </small>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function GhostCard({
  result,
  localizedGhost,
  expanded,
  selected,
  locale,
  onToggle,
  onSelect,
}: {
  result: CandidateResult;
  localizedGhost: Ghost | undefined;
  expanded: boolean;
  selected: boolean;
  locale: Locale;
  onToggle: () => void;
  onSelect: () => void;
}) {
  const ghost = localizedGhost ?? result.ghost;
  return (
    <article
      className={`ghost-card ghost-${result.status} ${selected ? "ghost-selected" : ""}`}
      aria-label={`${text(ghost.name, locale)} ghost card`}
    >
      <header className="ghost-card__header">
        <div>
          <p className="ghost-status">{statusLabel[result.status]}</p>
          <h3>{text(ghost.name, locale)}</h3>
        </div>
        <div className="ghost-actions">
          <button
            type="button"
            onClick={onSelect}
            aria-pressed={selected}
            aria-label={`${selected ? "Deselect" : "Select"} ${text(ghost.name, locale)}`}
          >
            {selected ? "Selected" : "Select"}
          </button>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={`${expanded ? "Collapse" : "Expand"} ${text(ghost.name, locale)}`}
          >
            {expanded ? "Collapse" : "Expand"}
          </button>
        </div>
      </header>
      <div className="ghost-evidence">
        <span>Evidence</span>
        {ghost.evidenceIds.map((id) => (
          <span key={id} className="tag">
            {id}
          </span>
        ))}
      </div>
      {expanded && (
        <div className="ghost-details">
          <dl className="facts-grid">
            <div>
              <dt>Speed</dt>
              <dd>
                {ghost.speed.base} m/s ({ghost.speed.min}–{ghost.speed.max})
              </dd>
            </div>
            <div>
              <dt>Hunt sanity</dt>
              <dd>
                {ghost.huntSanity.min}–{ghost.huntSanity.max}%
              </dd>
            </div>
            {ghost.speed.alternate?.length ? (
              <div>
                <dt>Alternate speed</dt>
                <dd>{ghost.speed.alternate.join(", ")} m/s</dd>
              </div>
            ) : null}
            {ghost.speed.losAcceleration !== undefined ? (
              <div>
                <dt>LOS acceleration</dt>
                <dd>+{ghost.speed.losAcceleration} m/s</dd>
              </div>
            ) : null}
          </dl>
          <DetailList
            title="Abilities"
            values={ghost.abilities.map((item) => text(item.description, locale))}
          />
          <DetailList
            title="Behaviors"
            values={ghost.behaviors.map((item) => text(item.description, locale))}
          />
          <DetailList
            title="Tells"
            values={ghost.tells.map((item) => text(item.description, locale))}
          />
          <DetailList
            title="Confirmation tests"
            values={ghost.confirmationTests.map((item) => text(item.description, locale))}
          />
          <DetailList
            title="Elimination tests"
            values={ghost.eliminationTests.map((item) => text(item.description, locale))}
          />
          <DetailList title="Tips" values={ghost.tips.map((item) => text(item, locale))} />
        </div>
      )}
      <ul className="reason-list" aria-label="Candidate reasoning">
        {result.reasons.slice(0, expanded ? undefined : 2).map((reason, index) => (
          <li key={`${reason.kind}-${index}`} className={`reason-${reason.outcome}`}>
            {reason.message}
          </li>
        ))}
      </ul>
    </article>
  );
}

function DetailList({ title, values }: { title: string; values: string[] }) {
  if (!values.length) return null;
  return (
    <section className="detail-list">
      <h4>{title}</h4>
      <ul>
        {values.map((value, index) => (
          <li key={`${title}-${index}`}>{value}</li>
        ))}
      </ul>
    </section>
  );
}

function ZeroEvidencePanel({
  state,
  onObservation,
}: {
  state: CandidateEngineState;
  onObservation: (observation: CandidateObservation) => void;
}) {
  const [speed, setSpeed] = useState("1.7");
  const [sanity, setSanity] = useState("50");
  const [accelerates, setAccelerates] = useState(true);
  const [behaviorId, setBehaviorId] = useState("spirit-incense-duration");
  const [observed, setObserved] = useState(true);
  const add = (observation: CandidateObservation) => onObservation(observation);
  return (
    <section className="zero-evidence-panel" aria-labelledby="zero-evidence-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Observation mode</p>
          <h2 id="zero-evidence-title">Zero Evidence</h2>
        </div>
        <span className="mode-badge">Evidence filters off</span>
      </div>
      <p className="section-help">
        Record what you observe. Candidates remain compatible until a typed observation eliminates
        them.
      </p>
      <div className="observation-grid">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            add({ kind: "speed", metersPerSecond: Number(speed) });
          }}
        >
          <label>
            Speed (m/s)
            <input
              aria-label="Speed observation"
              inputMode="decimal"
              value={speed}
              onChange={(event) => setSpeed(event.target.value)}
            />
          </label>
          <button type="submit">Add speed</button>
        </form>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            add({ kind: "hunt-sanity", sanity: Number(sanity) });
          }}
        >
          <label>
            Hunt sanity (%)
            <input
              aria-label="Hunt sanity observation"
              inputMode="decimal"
              value={sanity}
              onChange={(event) => setSanity(event.target.value)}
            />
          </label>
          <button type="submit">Add sanity</button>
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
              checked={accelerates}
              onChange={(event) => setAccelerates(event.target.checked)}
            />{" "}
            LOS acceleration
          </label>
          <button type="submit">Add LOS</button>
        </form>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            add({ kind: "behavior", behaviorId, observed });
          }}
        >
          <label>
            Behavior ID
            <input
              aria-label="Behavior observation ID"
              value={behaviorId}
              onChange={(event) => setBehaviorId(event.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={observed}
              onChange={(event) => setObserved(event.target.checked)}
            />{" "}
            Observed
          </label>
          <button type="submit">Add behavior</button>
        </form>
      </div>
      <div className="observation-history">
        <h3>Recorded observations</h3>
        {state.observations.length ? (
          <ul>
            {state.observations.map((observation, index) => (
              <li key={`${observation.kind}-${index}`}>
                <span>{observationLabel[observation.kind]}</span>
                <code>{JSON.stringify(observation)}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p>No observations yet.</p>
        )}
      </div>
    </section>
  );
}

function MapPanel({ maps, locale }: { maps: DomainMap[]; locale: Locale }) {
  const [selectedMapId, setSelectedMapId] = useState(
    maps.find((item) => item.id === "training-ground")?.id ?? maps[0]?.id ?? "",
  );
  const map = maps.find((item) => item.id === selectedMapId) ?? maps[0];
  if (!map)
    return (
      <section className="empty-state" aria-label="Maps">
        <h2>Maps unavailable</h2>
        <p>No local map data is available.</p>
      </section>
    );
  return (
    <section className="map-panel" aria-labelledby="map-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Offline tool</p>
          <h2 id="map-title">Maps</h2>
        </div>
        <span className="mode-badge">Local only</span>
      </div>
      <label>
        Map
        <select value={map.id} onChange={(event) => setSelectedMapId(event.target.value)}>
          {maps.map((item) => (
            <option key={item.id} value={item.id}>
              {text(item.name, locale)}
            </option>
          ))}
        </select>
      </label>
      <div className="map-preview" role="img" aria-label={`${text(map.name, locale)} map preview`}>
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

function SettingsPanel({
  document,
  onChange,
  onReset,
}: {
  document: SettingsDocument;
  onChange: (next: SettingsDocument) => void;
  onReset: () => void;
}) {
  const locale = document.settings.locale;
  const t = createTranslator(locale);
  const hotkeyFields = [
    ["toggleOverlay", "settings.toggleOverlay"],
    ["toggleInteraction", "settings.toggleInteraction"],
    ["startStopHunt", "settings.startStopHunt"],
    ["startIncense", "settings.startIncense"],
    ["startCooldown", "settings.startCooldown"],
    ["bpmTap", "settings.bpmTap"],
    ["resetBpm", "settings.resetBpm"],
  ] as const;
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
          {t("settings.locale")}
          <select
            aria-label={t("settings.locale")}
            value={locale}
            onChange={(event) => {
              const nextLocale = event.target.value === "es" ? "es" : "en";
              update({ locale: nextLocale });
            }}
          >
            <option value="en">{t("settings.english")}</option>
            <option value="es">{t("settings.spanish")}</option>
          </select>
        </label>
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
              update({ audio: { ...document.settings.audio, volume: Number(event.target.value) } })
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
        <fieldset className="hotkey-fields">
          <legend>{t("settings.hotkeys")}</legend>
          {hotkeyFields.map(([key, translationKey]) => (
            <label key={key}>
              {t(translationKey)}
              <input
                value={document.settings.hotkeys[key]}
                aria-label={t(translationKey)}
                onChange={(event) =>
                  update({ hotkeys: { ...document.settings.hotkeys, [key]: event.target.value } })
                }
              />
            </label>
          ))}
        </fieldset>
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
  children,
}: {
  id: PanelId;
  title: string;
  state: DistributedPanelState;
  onCollapse: (id: PanelId) => void;
  onHide: (id: PanelId) => void;
  onFocus: (id: PanelId) => void;
  onDrag: (id: PanelId, event: React.PointerEvent<HTMLButtonElement>) => void;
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
            aria-label={`${state.collapsed ? "Expand" : "Collapse"} ${title}`}
            onClick={() => onCollapse(id)}
          >
            {state.collapsed ? "Expand" : "Collapse"}
          </button>
          <button type="button" aria-label={`Hide ${title}`} onClick={() => onHide(id)}>
            Hide
          </button>
        </div>
      </header>
      <button
        type="button"
        className="panel-drag-handle"
        aria-label={`Move ${title} panel`}
        onPointerDown={(event) => onDrag(id, event)}
      >
        <span aria-hidden="true">⋮⋮</span> Move panel
      </button>
      {!state.collapsed ? <div className="distributed-panel__body">{children}</div> : null}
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
  timerState,
  bpmState,
  panelStates,
  mode,
  interactionMessage,
  onSearch,
  onCycle,
  onToggleCandidate,
  onSelectGhost,
  onObservation,
  onToggleZeroEvidence,
  onTimerStart,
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
  onReset,
  onResetSettings,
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
  timerState: TimerEngineSnapshot;
  bpmState: AudioSessionSnapshot;
  panelStates: DistributedPanelStates;
  mode: OverlayMode;
  interactionMessage: string;
  onSearch: (value: string) => void;
  onCycle: (id: string) => void;
  onToggleCandidate: (id: string) => void;
  onSelectGhost: (id: string) => void;
  onObservation: (observation: CandidateObservation) => void;
  onToggleZeroEvidence: () => void;
  onTimerStart: (kind: TimerKind) => void;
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
  onReset: () => void;
  onResetSettings: () => void;
  onRescue: () => void;
}) {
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
    >
      {children}
    </PanelFrame>
  );
  const shouldRender = (id: PanelId) => activePanel === undefined || activePanel === id;
  return (
    <div
      className="distributed-overlay"
      data-panel={activePanel}
      aria-label="Distributed investigation panels"
    >
      {shouldRender("evidence")
        ? renderPanel(
            "evidence",
            "Evidence and candidates",
            <>
              <CompactInvestigationPane
                evidences={catalog.evidences}
                ghosts={catalog.ghosts}
                candidateState={candidateState}
                candidateResults={candidateResults}
                candidateCount={candidateCount}
                locale={locale}
                search={search}
                expanded={expanded}
                selectedGhostId={selectedGhostId}
                onSearch={onSearch}
                onCycle={onCycle}
                onToggle={onToggleCandidate}
                onSelect={onSelectGhost}
              />
              <button
                type="button"
                className={`zero-toggle ${candidateState.difficulty.zeroEvidence ? "active" : ""}`}
                aria-pressed={candidateState.difficulty.zeroEvidence}
                onClick={onToggleZeroEvidence}
              >
                {candidateState.difficulty.zeroEvidence
                  ? "Exit Zero Evidence"
                  : "Enter Zero Evidence"}
              </button>
              {candidateState.difficulty.zeroEvidence ? (
                <ZeroEvidencePanel state={candidateState} onObservation={onObservation} />
              ) : null}
            </>,
          )
        : null}
      {shouldRender("timers")
        ? renderPanel(
            "timers",
            "Timers",
            <div className="timer-panel-content" aria-label="Timer controls">
              <TimerCard
                kind="hunt"
                timer={timers.get("hunt")}
                onStart={() => onTimerStart("hunt")}
                onStop={() => onTimerStop("hunt")}
                onReset={() => onTimerReset("hunt")}
              />
              <TimerCard
                kind="incense"
                timer={timers.get("incense")}
                onStart={() => onTimerStart("incense")}
                onStop={() => onTimerStop("incense")}
                onReset={() => onTimerReset("incense")}
              />
              <TimerCard
                kind="cooldown"
                timer={timers.get("cooldown")}
                onStart={() => onTimerStart("cooldown")}
                onStop={() => onTimerStop("cooldown")}
                onReset={() => onTimerReset("cooldown")}
              />
            </div>,
          )
        : null}
      {shouldRender("bpm")
        ? renderPanel(
            "bpm",
            "BPM and movement",
            <div className="bpm-panel-content" aria-live="polite">
              <span>BPM</span>
              <strong className="bpm-value">
                {bpmState.measurement.bpm === null
                  ? "—"
                  : formatDecimal(bpmState.measurement.bpm, locale)}
              </strong>
              <span>m/s</span>
              <strong className="bpm-value">
                {bpmState.measurement.metersPerSecond === null
                  ? "—"
                  : formatDecimal(bpmState.measurement.metersPerSecond, locale)}
              </strong>
              <div className="bpm-panel-actions">
                <button type="button" onClick={onBpmStart} disabled={bpmState.state === "running"}>
                  Start BPM
                </button>
                <button type="button" onClick={onBpmTap} disabled={bpmState.state !== "running"}>
                  Tap BPM
                </button>
                <button type="button" onClick={onBpmStop} disabled={bpmState.state !== "running"}>
                  Stop BPM
                </button>
              </div>
            </div>,
          )
        : null}
      {shouldRender("controls")
        ? renderPanel(
            "controls",
            "Controls",
            <div className="controls-panel-content">
              <p role="status" aria-live="polite">
                {interactionMessage}
              </p>
              <button type="button" onClick={onModeToggle}>
                {mode === "edit" ? "Enter Gameplay mode" : "Enter Edit mode"}
              </button>
              <div className="panel-recovery-actions">
                {panelIds
                  .filter((id) => !panelStates[id].visible)
                  .map((id) => (
                    <button type="button" key={id} onClick={() => onShow(id)}>
                      Show {id} panel
                    </button>
                  ))}
                <button type="button" onClick={onRescue}>
                  Rescue interaction (Ctrl+Shift+I)
                </button>
              </div>
              <div className="controls-secondary-actions">
                <button type="button" onClick={onReset}>
                  Reset investigation
                </button>
                <button type="button" onClick={onResetSettings}>
                  Reset panel layout
                </button>
              </div>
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
    if (!loaded.settings.overlay.clickThrough) return loaded;
    return {
      ...loaded,
      settings: {
        ...loaded.settings,
        overlay: { ...loaded.settings.overlay, clickThrough: false },
      },
    };
  }, [settingsStore]);
  const [settingsDocument, setSettingsDocument] =
    useState<SettingsDocument>(initialSettingsDocument);
  const settings = settingsDocument.settings;
  const locale: Locale = settings.locale;
  const t = createTranslator(locale);
  // Native panel bounds are persisted by the controller in physical
  // coordinates. Keep the legacy localStorage position seam only for the
  // single-window fallback; mixing both stores lets one renderer overwrite the
  // native source of truth.
  const layout = services.layout ?? (services.windowPort?.initialize ? undefined : localLayout);
  const [catalog, setCatalog] = useState<CatalogState>({ status: "loading" });
  const [candidateState, setCandidateState] = useState<CandidateEngineState>(() =>
    services.candidateEngine.initialState({ locale }),
  );
  const [viewMode, setViewMode] = useState<ViewMode>(initialViewMode);
  const [panel, setPanel] = useState<Panel>("journal");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selectedGhostId, setSelectedGhostId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState(() => settings.overlay.position);
  const [opacity, setOpacity] = useState(() => settings.overlay.opacity);
  const [scale, setScale] = useState(() => settings.overlay.scale);
  const [panelStates, setPanelStates] = useState<DistributedPanelStates>(distributedPanelDefaults);
  const [panelMode, setPanelMode] = useState<OverlayMode>("edit");
  const [panelActionError, setPanelActionError] = useState<string | null>(null);
  const [dragOrigin, setDragOrigin] = useState<{
    pointerX: number;
    pointerY: number;
    x: number;
    y: number;
  } | null>(null);
  const timerState = useTimerState(services.timers, services.timerRenderClock);
  const bpmState = useBpmState(services.bpm);

  useEffect(() => {
    return () => {
      services.timers.resetAll();
      void services.bpm.stop();
    };
  }, [services.bpm, services.timers]);

  const persistSettings = useCallback(
    (next: SettingsDocument) => {
      try {
        setSettingsDocument(settingsStore.save(next));
        setError(null);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Settings could not be saved");
      }
    },
    [settingsStore],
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
            `Panel state synchronization unavailable: ${reason instanceof Error ? reason.message : String(reason)}`,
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
            `Panel layout unavailable: ${reason instanceof Error ? reason.message : String(reason)}`,
          );
      });
    return () => {
      active = false;
    };
  }, [ownsWindowLifecycle, services.windowPort]);

  useEffect(() => {
    let active = true;
    setCatalog({ status: "loading" });
    void Promise.all([
      services.provider.getEvidences(locale),
      services.provider.getGhosts(locale),
      services.maps.listMaps(locale),
    ])
      .then(([evidences, ghosts, maps]) => {
        if (active) setCatalog({ status: "ready", evidences, ghosts, maps });
      })
      .catch((reason: unknown) => {
        if (active)
          setCatalog({
            status: "error",
            message: reason instanceof Error ? reason.message : "Local data could not be loaded",
          });
      });
    return () => {
      active = false;
    };
  }, [locale, services.maps, services.provider]);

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
      setError(reason instanceof Error ? reason.message : "Candidate evaluation failed");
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
        setError(reason instanceof Error ? reason.message : "Observation could not be recorded");
      }
    },
    [services.candidateEngine],
  );
  const toggleZeroEvidence = useCallback(() => {
    setCandidateState((state) => ({
      ...state,
      difficulty: { ...state.difficulty, zeroEvidence: !state.difficulty.zeroEvidence },
    }));
  }, []);
  const startTimer = useCallback(
    (kind: TimerKind) => {
      try {
        if (kind === "hunt") services.timers.startHunt();
        else if (kind === "incense") services.timers.startIncense();
        else services.timers.startCooldown();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Timer could not be started");
      }
    },
    [services.timers],
  );
  const stopTimer = useCallback(
    (kind: TimerKind) => {
      try {
        services.timers.stop(kind);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Timer could not be stopped");
      }
    },
    [services.timers],
  );
  const resetTimer = useCallback(
    (kind: TimerKind) => {
      try {
        services.timers.reset(kind);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Timer could not be reset");
      }
    },
    [services.timers],
  );
  const startBpm = useCallback(() => {
    void services.bpm
      .start("fixture")
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : "BPM could not start"),
      );
  }, [services.bpm]);
  const tapBpm = useCallback(() => {
    try {
      services.bpm.tap();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "BPM tap failed");
    }
  }, [services.bpm]);
  const stopBpm = useCallback(() => {
    void services.bpm
      .stop()
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : "BPM could not stop"),
      );
  }, [services.bpm]);
  const dragStart = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      if (services.windowPort?.startDragging) {
        void services.windowPort
          .startDragging()
          .catch((reason: unknown) =>
            setError(reason instanceof Error ? reason.message : "Window could not be moved"),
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
          setError(reason instanceof Error ? reason.message : "Opacity could not be applied"),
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
            reason instanceof Error ? reason.message : "Native panel mode could not be applied",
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
        .catch((reason: unknown) => panelError(reason, `Unable to focus ${id} panel`));
    },
    [panelError, panelMode, services.windowPort],
  );
  const panelDrag = useCallback(
    (id: PanelId, event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || panelMode !== "edit") return;
      event.preventDefault();
      if (!services.windowPort?.startPanelDragging) {
        panelError(new Error("Native panel drag is unavailable"), "Unable to move panel");
        return;
      }
      void services.windowPort
        .startPanelDragging(id)
        .catch((reason: unknown) => panelError(reason, `Unable to move ${id} panel`));
    },
    [panelError, panelMode, services.windowPort],
  );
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
          panelError(reason, `Unable to ${collapsed ? "collapse" : "expand"} ${id} panel`);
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
          panelError(reason, `Unable to ${visible ? "show" : "hide"} ${id} panel`);
        }
      })();
    },
    [panelError, persistPanelLayout, services.windowPort],
  );
  const panelRescue = useCallback(() => {
    void (async () => {
      try {
        if (services.windowPort?.rescueInteraction) await services.windowPort.rescueInteraction();
        else await services.windowPort?.setInteractive?.(true);
        setPanelMode("edit");
        setPanelActionError(null);
      } catch (reason) {
        panelError(reason, "Interaction rescue failed; use Ctrl+Shift+I or native focus");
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
        `No se pudo registrar el atajo de rescate Ctrl+Shift+I. La aplicación seguirá en modo Edición: usa el botón «Overlay mode» para alternar y «Escape» cuando la ventana tenga el foco. Detalle: ${reason instanceof Error ? reason.message : String(reason)}`,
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
            reason instanceof Error ? reason.message : "Interaction rescue could not be enabled",
          );
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [initialViewMode, services.interactionRescue, services.windowPort]);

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
        candidateState={candidateState}
        candidateResults={filteredResults.filter((result) => result.compatible)}
        candidateCount={results.filter((result) => result.compatible).length}
        locale={locale}
        search={search}
        expanded={expanded}
        selectedGhostId={selectedGhostId}
        onSearch={setSearch}
        onCycle={cycle}
        onToggle={(id) =>
          setExpanded((current) => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })
        }
        onSelect={setSelectedGhostId}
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
      onTimerStart={startTimer}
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
          <strong>Panel interaction needs attention</strong>
          <span>{panelActionError}</span>
          <button
            type="button"
            onClick={() => setPanelActionError(null)}
            aria-label="Dismiss panel error"
          >
            Dismiss
          </button>
        </div>
      ) : null}
      {catalog.status === "loading" ? (
        <div className="loading-state" role="status" aria-live="polite">
          Loading local investigation data…
        </div>
      ) : null}
      {catalog.status === "error" ? (
        <div className="empty-state" role="alert">
          <h2>Local data unavailable</h2>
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
              timerState={timerState}
              bpmState={bpmState}
              panelStates={panelStates}
              mode={panelMode}
              interactionMessage={
                panelActionError ??
                (panelMode === "edit"
                  ? "Edit mode: panel controls are interactive."
                  : "Gameplay mode: panel content is click-through.")
              }
              onSearch={setSearch}
              onCycle={cycle}
              onToggleCandidate={(id) =>
                setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onSelectGhost={setSelectedGhostId}
              onObservation={addObservation}
              onToggleZeroEvidence={toggleZeroEvidence}
              onTimerStart={startTimer}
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
              onReset={reset}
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
                    panelError(reason, "Unable to reset panel layout");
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
                <EvidencePanel
                  evidences={catalog.evidences}
                  state={candidateState}
                  onCycle={cycle}
                  locale={locale}
                />
                <button
                  type="button"
                  className={`zero-toggle ${candidateState.difficulty.zeroEvidence ? "active" : ""}`}
                  aria-pressed={candidateState.difficulty.zeroEvidence}
                  onClick={toggleZeroEvidence}
                >
                  {candidateState.difficulty.zeroEvidence
                    ? "Exit Zero Evidence"
                    : "Enter Zero Evidence"}
                </button>
              </aside>
              <section className="journal-content" aria-labelledby="journal-title">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">{t("journal.eyebrow")}</p>
                    <h2 id="journal-title">{t("journal.title")}</h2>
                  </div>
                  <strong className="candidate-count" aria-live="polite">
                    {results.filter((result) => result.compatible).length} remaining
                  </strong>
                </div>
                <div className="journal-tools">
                  <label className="search-field">
                    Search ghosts
                    <input
                      type="search"
                      placeholder="Search by name or ID"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </label>
                  <div className="bulk-actions">
                    <button
                      type="button"
                      onClick={() => setExpanded(new Set(results.map((result) => result.ghostId)))}
                    >
                      Expand all
                    </button>
                    <button type="button" onClick={() => setExpanded(new Set())}>
                      Collapse all
                    </button>
                    <button type="button" onClick={reset}>
                      Reset evidence
                    </button>
                  </div>
                </div>
                {candidateState.difficulty.zeroEvidence ? (
                  <ZeroEvidencePanel state={candidateState} onObservation={addObservation} />
                ) : null}
                <div className="ghost-list">
                  {filteredResults.length ? (
                    filteredResults.map((result) => (
                      <GhostCard
                        key={result.ghostId}
                        result={result}
                        localizedGhost={catalog.ghosts.find((ghost) => ghost.id === result.ghostId)}
                        expanded={expanded.has(result.ghostId)}
                        selected={selectedGhostId === result.ghostId}
                        locale={locale}
                        onToggle={() =>
                          setExpanded((current) => {
                            const next = new Set(current);
                            if (next.has(result.ghostId)) next.delete(result.ghostId);
                            else next.add(result.ghostId);
                            return next;
                          })
                        }
                        onSelect={() => setSelectedGhostId(result.ghostId)}
                      />
                    ))
                  ) : (
                    <div className="empty-state">
                      <h3>No candidates</h3>
                      <p>Reset evidence or remove a restriction to restore candidates.</p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          ) : null}
          {viewMode === "full" && panel === "maps" ? (
            <MapPanel maps={catalog.maps} locale={locale} />
          ) : null}
          {viewMode === "full" && panel === "settings" ? (
            <SettingsPanel
              document={settingsDocument}
              onChange={persistSettings}
              onReset={resetSettings}
            />
          ) : null}
          {viewMode === "full" && panel === "journal" ? (
            <div className="journal-hud">
              {hud}
              <button type="button" className="reset-layout" onClick={resetLayout}>
                Reset layout
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
