# Full-screen non-blocking panel overlay specification

Status: **IMPLEMENTATION-READY SPECIFICATION — documentation only**  
Scope: replace the current single 420×240 overlay window with independently
movable, collapsible native panel windows.  This document is normative for the
implementation slices and acceptance IDs below; it does not claim that the
Windows/game checks have been run.

## 1. Decision summary

Use **one Tauri process with one native transparent window per visible panel**.
The windows are borderless, always-on-top, skip the taskbar, and are sized to
the panel's content bounds. There is no full-display native overlay window and
there is no opaque background. The initial panel set is:

| ID | Contents | Default logical size | Default anchor |
| --- | --- | ---: | --- |
| `evidence` | evidence state and candidates | 360×420 | top-left |
| `timers` | hunt, incense, and cooldown timers | 300×240 | top-right |
| `bpm` | BPM and m/s measurement | 280×180 | bottom-left |
| `controls` | mode, panel visibility, reset, and shortcut status | 320×160 | bottom-right |

The panel registry and native window labels are stable (`panel-evidence`,
`panel-timers`, `panel-bpm`, and `panel-controls`). The shared renderer bundle
loads `?panel=<id>` and renders only that panel in a panel window. A hidden
`main` window may remain as a controller/IPC owner during migration, but it is
not visible, interactive, or part of the hit surface. The implementation must
not keep the current visible `main` window as a fifth overlay window.

### Why multiple windows

Tauri/Windows can create a transparent, borderless, always-on-top window and
can set whole-window cursor ignoring (`set_ignore_cursor_events`). That is
enough for the current compact HUD, but it is not a per-element Windows hit
test. A full-screen transparent window with CSS `pointer-events: none` on the
root and `auto` on cards still owns an HWND over the entire display; unless a
new native `WM_NCHITTEST`/hit-region implementation is added, transparent
areas can intercept game input. Toggling whole-window ignore on pointer motion
cannot solve this because a click-through window cannot reliably receive the
pointer motion needed to toggle itself.

Separate panel windows provide the required invariant by construction:

* only the rectangles occupied by visible panels have an overlay HWND;
* empty gameplay space has no overlay HWND and therefore remains game input;
* each panel can independently switch between native hit-testing and
  click-through;
* native drag, focus, z-order, bounds, and recovery are scoped to a panel;
* a collapsed panel keeps only its header-sized HWND, while a hidden panel has
  no window/hit region.

The tradeoff is more native lifecycle and synchronization code. It is accepted
because it makes the non-blocking requirement testable without undocumented
window-manager behavior. A single-window design is acceptable only if a future
native hit-test implementation proves point-by-point forwarding on Windows and
replaces this decision through a new decision record; renderer CSS alone is not
evidence.

### Supported display mode

The supported game configuration is **borderless fullscreen** (or ordinary
windowed mode for development). Exclusive DirectX fullscreen remains an OS
limitation without injection and is explicitly outside this feature's support
claim. No process discovery, injection, anti-cheat bypass, or game API is part
of this design.

## 2. Observable state machine and input semantics

The renderer has one app-level mode, while each panel has independent
visibility and collapse state.

```text
                    visible mode control / global toggle
  EDIT  <------------------------------------------------>  GAMEPLAY
    ^                                                        |
    | Ctrl+Shift+I rescue (if registered)                    | Escape is game input
    +--------------------------------------------------------+
```

### App modes

| Mode | Native hit-testing | Keyboard focus | Empty display area | Panel area |
| --- | --- | --- | --- | --- |
| `edit` | enabled for each visible panel | only after an explicit panel click; no automatic focus steal | game receives input | panel receives input |
| `gameplay` | disabled for each visible panel | game remains foreground; panels never request focus | game receives input | game receives input |

Startup always enters `edit`, even if the previous session was in gameplay mode.
This is a recovery guarantee: a failed global shortcut registration cannot
strand a fresh launch in click-through mode. The mode is not persisted. The
player uses the visible `Gameplay mode` control or the configurable
`toggle-edit-mode` shortcut to enter gameplay mode. Returning to edit never
expands or unhides panels.

When entering `gameplay`, issue `set_ignore_cursor_events(true)` to every
visible panel before updating the renderer mode. Do not focus a panel or call a
generic “focus game” operation; preserving the current foreground game is the
safe behavior. When entering `edit`, set ignore to false for visible panels,
then update the mode. Do not focus any panel until the player clicks one.

### Panel states and controls

Each panel has `visible: boolean` and `collapsed: boolean`:

* **Visible + expanded:** the native window bounds contain the full panel. The
  header has labelled `Collapse`, `Hide`, and `Move` controls. The body owns its
  own scrolling region.
* **Visible + collapsed:** the native window is resized to the header's minimum
  height. The body is removed from layout and has `aria-hidden="true"`; the
  header remains usable. `Expand` restores the last expanded size, clamped to
  the current monitor work area.
* **Hidden:** the native window is hidden (or destroyed after a lifecycle-safe
  delay) and contributes no hit region. Hidden panels can be shown from the
  controls panel or the global `toggle-overlay` action. If all panels are
  hidden, `toggle-overlay` shows the controls panel first, then the remaining
  panels on a second invocation.

Clicking a panel body raises it to the front of the overlay z-order and records
its `zIndex`; this is the reorder operation. The move handle is the only place
that starts a native drag. Buttons, links, inputs, text selection, and scroll
areas must not start a drag. A drag commits the panel's final bounds on pointer
up; a cancelled drag restores the last committed bounds.

The controls panel remains hideable. Its visible `Show panels` button is the
normal recovery path while at least one panel is visible; the global
`toggle-overlay` shortcut is the recovery path when it is hidden.

### Focus, Escape, rescue, and recovery

1. A pointer click on a visible panel in `edit` may activate that panel's
   window. Focus rings and accessible names identify the focused control.
2. `Alt` toggles between `edit` and `gameplay` even while Phasmophobia owns
   focus, so the cursor can be used on a panel without first refocusing the
   overlay. `Escape` is handled by the focused panel only. If a drag is active it
   cancels the drag first. Otherwise it closes the panel's transient popover or
   clears an active text field. If no transient UI remains, it exits `edit` to
   `gameplay` and releases panel hit-testing. Escape in `gameplay` is not
   intercepted and is delivered to the game.
3. The reserved rescue action `Ctrl+Shift+I` is registered natively and only
   acts on a press event (never key-repeat). It sets every visible panel to
   interactive, enters `edit`, and focuses the controls panel if visible;
   otherwise it shows/focuses the first visible panel. It emits
   `overlay-interaction-rescue` to all renderer windows.
4. The Windows Alt listener emits one interaction event per press and ignores
   key-repeat; releasing Alt does not change the current mode.
5. The current v1 settings default assigns `toggleInteraction` to
   `CTRL+SHIFT+I`, which collides with rescue. Migration MUST reserve
   `CTRL+SHIFT+I` and repair that old value to `CTRL+SHIFT+P` (or the user's
   prior non-reserved value). The reserved rescue binding is not configurable.
6. If rescue registration fails because Windows or another application owns
   the key, startup continues in `edit` and the controls panel displays an
   actionable warning: “Rescue shortcut unavailable; use Enter edit mode in
   Controls.” The warning includes the native error for diagnostics but never
   blocks startup. The visible mode button remains the authoritative fallback.
7. If a user-configurable shortcut conflicts with another app shortcut, the
   native registration failure is surfaced in settings, the previous binding
   remains active, and no renderer-only `keydown` fallback is installed while
   the game is focused. Duplicate app assignments are rejected before touching
   the native registrar.

### Shortcut contract

Timer controls use one toggle action and one reset action per timer:

| Action | Default | Scope | Repeat behavior |
| --- | --- | --- | --- |
| `toggle-overlay` | `CTRL+SHIFT+O` | global | once per press |
| `toggle-edit-mode` | `CTRL+SHIFT+P` | global | once per press |
| `toggle-hunt` | `F6` | global | once per press |
| `reset-hunt` | `CTRL+F6` | global | once per press |
| `toggle-incense` | `F7` | global | once per press |
| `reset-incense` | `CTRL+F7` | global | once per press |
| `toggle-cooldown` | `F8` | global | once per press |
| `reset-cooldown` | `CTRL+F8` | global | once per press |
| `bpm-tap` | `F9` | global | once per press |
| `reset-bpm` | `CTRL+F9` | global | once per press |
| `interaction-rescue` | `CTRL+SHIFT+I` | reserved global | once per press |

The implementation may retain the serialized legacy action key
`toggle-interaction` as a migration alias, but the runtime action is
`toggle-edit-mode`. The registrar must receive only normalized uppercase
strings. On remap, register the replacement first; release the old binding
only after replacement succeeds. A failed replacement leaves the old shortcut
and handler untouched. Native `Pressed` events dispatch once; `Released` and
repeat events are ignored.

## 3. Renderer/native boundary

The native side owns OS facts and operations; the renderer owns product state
and panel content. Neither side reaches through the other's boundary.

### Renderer-owned responsibilities

* `OverlayMode`, panel visibility/collapse/order, panel content, accessible
  labels, drag intent, and transient focus state.
* Point hit-region semantics in the renderer test model (which panel rectangle
  contains a point, and which points are empty).
* Calling the injected adapter for lifecycle, bounds, click-through, focus,
  and drag operations; no direct Tauri calls in `packages/ui`.
* Validating layout data returned by native IPC before applying it and writing
  a debounced snapshot after each committed move/resize/collapse/hide/order
  change.

### Native-owned responsibilities

* Create/destroy/show/hide windows with stable panel labels.
* Transparent, borderless, always-on-top, taskbar-hidden, non-shadow panel
  configuration.
* Whole-window ignore-cursor toggling for each panel, native drag initiation,
  focus, z-order, physical bounds, monitor enumeration, and DPI conversion.
* Global shortcut registration, press/repeat filtering, conflict/error status,
  and rescue event emission.
* Reading/writing the versioned layout document in the per-user app data
  location, atomically replacing the file and retaining a recoverable backup.
  Native JSON is an untrusted boundary: parse/version-check before use and
  return a typed error rather than panic or silently applying arbitrary window
  coordinates.

### Stable TypeScript contracts

These are the minimum contracts; names may vary only with an equivalent API
and test coverage.

```ts
type PanelId = "evidence" | "timers" | "bpm" | "controls";
type OverlayMode = "edit" | "gameplay";

type PhysicalRect = Readonly<{
  x: number; y: number; width: number; height: number;
}>;
type MonitorContext = Readonly<{
  id: string;                 // stable device name when available
  workArea: PhysicalRect;    // virtual-screen physical coordinates
  dpi: number;               // effective X DPI; 96 is the baseline
}>;

type PanelLayout = Readonly<{
  id: PanelId;
  visible: boolean;
  collapsed: boolean;
  bounds: PhysicalRect;
  expandedBounds: PhysicalRect;
  zIndex: number;
}>;

type LayoutDocumentV2 = Readonly<{
  schemaVersion: 2;
  monitor: Readonly<{
    id: string | null;
    workArea: PhysicalRect;
    dpi: number;
  }>;
  panels: Readonly<Record<PanelId, PanelLayout>>;
}>;

interface PanelWindowAdapter {
  create(id: PanelId, bounds: PhysicalRect): Promise<void>;
  show(id: PanelId): Promise<void>;
  hide(id: PanelId): Promise<void>;
  destroy(id: PanelId): Promise<void>;
  setBounds(id: PanelId, bounds: PhysicalRect): Promise<void>;
  setInteractive(id: PanelId, interactive: boolean): Promise<void>;
  setAlwaysOnTop(id: PanelId, value: boolean): Promise<void>;
  focus(id: PanelId): Promise<void>;
  startDragging(id: PanelId): Promise<void>;
  getMonitors(): Promise<readonly MonitorContext[]>;
}

interface PanelLayoutStore {
  read(): Promise<unknown | null>;
  write(document: LayoutDocumentV2): Promise<void>;
  clear(): Promise<void>;
}
```

The native IPC command/event names should be stable and panel-qualified:
`panel_create`, `panel_show`, `panel_hide`, `panel_destroy`,
`panel_set_bounds`, `panel_set_interactive`, `panel_set_always_on_top`,
`panel_focus`, `panel_start_dragging`, `panel_get_monitors`,
`panel_layout_read`, `panel_layout_write`, `panel_layout_reset`, and
`overlay-interaction-rescue`. `panel_set_bounds` accepts finite integer
physical coordinates only; reject NaN, infinity, negative dimensions, and
coordinates outside a bounded virtual-screen range before calling Windows.

The renderer must not infer DPI from `window.devicePixelRatio` alone. Native
returns the monitor work area and effective DPI; renderer CSS uses logical px,
while the adapter converts to physical px at the window boundary.

## 4. Persistence, bounds, and migration

### Bounds rules

* Store native window rectangles as integer **physical virtual-screen
  coordinates**. Negative x/y are valid for monitors left or above the primary
  display.
* The minimum visible recovery target is 48×32 physical pixels (a move/header
  region). Expanded panel minimums are `evidence 280×180`, `timers 240×160`,
  `bpm 220×140`, and `controls 260×120` logical px before DPI conversion.
* Clamp every restored or committed rectangle to the selected monitor's work
  area while preserving at least the recovery target inside the work area.
  Width/height are clamped to the work-area dimensions; never clamp to the
  full monitor rectangle containing taskbars.
* A panel is considered off-screen when its intersection with all current
  monitor work areas is less than 48×32 physical px. Off-screen panels are
  remapped to defaults on the current primary monitor and a non-blocking
  “Layout reset for this display” status is shown.
* Do not use CSS transforms to position native windows. CSS scale is for panel
  content only; native bounds are the source of truth for hit-testing.

### Default layout

At 96 DPI, inset each rectangle 24 logical px from the selected work-area edge;
at other DPIs convert the inset and default sizes using `dpi / 96`. The default
layout is:

* evidence: top-left, 360×420;
* timers: top-right, 300×240;
* bpm: bottom-left, 280×180;
* controls: bottom-right, 320×160.

If a monitor is too small, place panels in the same corner order, clamp sizes,
then stack them vertically without overlap where possible. Overlap is allowed
after a user move and is resolved by z-order, not by silently moving the user's
other panels.

### Version 2 document and migration

`LayoutDocumentV2` is stored independently of `AppSettings` under the same
settings subsystem (for example, a `layout` property in a future settings
document or a dedicated app-data file). The schema version is explicit and the
parser is strict. Writes are debounced (maximum 250 ms after the last layout
change) and flushed on hide, reset, and graceful shutdown.

Migration requirements:

1. A missing layout creates V2 defaults on the current primary monitor.
2. The current V1 `settings.overlay.position` is treated as the legacy compact
   window origin. Map it to the controls panel's top-left, clamp it, and use
   defaults for the other panels. V1 opacity and scale remain app preferences;
   V1 `clickThrough: true` is ignored for startup mode so first launch is safe
   and interactive.
3. A V1 `toggleInteraction: CTRL+SHIFT+I` value is repaired to
   `CTRL+SHIFT+P` because `CTRL+SHIFT+I` is reserved for rescue. Preserve a
   different non-reserved value. If repair or any other field fails strict
   validation, use the documented defaults and show a recoverable migration
   status; never register a malformed key or window rectangle.
4. A future layout version is not partially applied. Keep the backup, use
   defaults, and show “Unsupported layout settings were reset.”
5. `Reset layout` clears the V2 document, destroys/recreates or resizes all
   panel windows to current-monitor defaults, clears migration warnings, and
   writes a fresh V2 snapshot. `Reset settings` includes `Reset layout`.

The layout document must never persist the transient app mode, focused element,
drag-in-progress state, native window handle, process ID, or screen contents.

## 5. Implementation file map

This is a file-level guide, not a request to edit these files in the
specification slice.

| Boundary | Likely files | Required change |
| --- | --- | --- |
| Native manager | `apps/desktop/src-tauri/src/main.rs`, `apps/desktop/src-tauri/tauri.conf.json` | Registry, dynamic panel windows, monitor/DPI/bounds commands, per-panel hit-testing, atomic layout store, reserved rescue registration; remove visible compact-window assumptions. |
| Native renderer adapter | `apps/desktop/src/native/window.ts`, `apps/desktop/src/native/index.ts` | Replace single-window methods with `PanelWindowAdapter`, strict physical-rect validation, mode fan-out, and layout store adapter. |
| Shortcuts | `apps/desktop/src/native/shortcuts.ts`, `packages/domain/src/schemas.ts` | Add reserved rescue semantics, `toggle-edit-mode` alias/migration, duplicate/conflict status, and repeat filtering. |
| Settings/data | `packages/settings/src/index.ts`, `packages/domain/src/schemas.ts` | V2 layout schema, V1 migration, off-screen/DPI normalization, reset and backup behavior. |
| Renderer shell | `packages/ui/src/OverlayApp.tsx`, `packages/ui/src/index.ts` | Panel router, app mode state machine, independent panel controls, drag/resize commit, rescue/error banner, cross-window event synchronization. |
| Styling | `apps/desktop/src/styles.css` | Transparent document/root, panel-local surfaces, panel-local scroll, no full-screen hit surface, visible focus/drag affordances, responsive minimums. |
| Tests | `tests/native/*`, `tests/domain/*`, `tests/settings/*`, `tests/ui/*`, `tests/e2e/*` | Implement the acceptance IDs in Section 7; retain deterministic adapter tests and add multi-window/hit-region contracts. |
| Manual evidence | `tests/manual/native-window-certification.md`, `tests/manual/phasmophobia-certification.md` | Add panel, monitor/DPI, borderless-fullscreen, focus, Alt-Tab, minimize/restore, and shortcut conflict rows. |

No product code, dependency, native behavior, game/process access, asset, or
third-party design change belongs in this specification commit.

## 6. Minimal coder DAG and write-conflict plan

The following slices are the smallest practical sequence. Parallel slices must
not edit the same files.

| Slice | Depends on | Owns these files | Deliverable |
| --- | --- | --- | --- |
| P0 Contract | — | `packages/domain/src/schemas.ts`, `packages/domain/src/index.ts`, new pure layout-contract module/tests | `PanelId`, V2 schema, mode/state types, migration fixtures, rect normalization contract. |
| P1 Settings migration | P0 | `packages/settings/src/index.ts`, `tests/settings/*` | V1→V2 migration, backup/future-schema/corrupt handling, reset tests. |
| P2 Native windows | P0 | `apps/desktop/src-tauri/src/main.rs`, `apps/desktop/src-tauri/tauri.conf.json`, `tests/native/window-manager.test.ts` | Panel registry, transparent windows, per-panel hit-testing, physical bounds, monitors/DPI, native command tests. |
| P3 Renderer adapter/shortcuts | P0, P2 command names | `apps/desktop/src/native/window.ts`, `apps/desktop/src/native/shortcuts.ts`, `apps/desktop/src/native/index.ts`, corresponding native tests | Injectable adapter, mode fan-out, rescue reservation, conflict-safe remap/error semantics. |
| P4 Panel renderer | P0, P3 | `packages/ui/src/OverlayApp.tsx`, `packages/ui/src/index.ts`, `apps/desktop/src/styles.css`, `apps/desktop/src/App.tsx`, `tests/ui/*` | Panel router, independent controls, drag/collapse/hide/reorder, app mode and focus semantics. |
| P5 Integration QA | P1–P4 | `tests/e2e/*`, `tests/manual/*`, `docs/testing.md` only if command additions are needed | Deterministic hit-region/multi-window harness, real Tauri smoke flow, manual evidence template. |

P0 and P2 can run in parallel only if P2 uses an agreed temporary contract
fixture and does not edit P0 files. P1 and P2 can then run in parallel. P3
waits for the native command names; P4 waits for P3; P5 is last.

Write-conflict rules:

* Only P0 edits domain contracts. Only P1 edits settings migration. Do not
  place schema migration logic in `OverlayApp.tsx`.
* Only P2 edits Rust/config. P3 must not “fix” Rust command names in its own
  lane; report a contract mismatch instead.
* P4 owns UI tests; P3 owns native seam tests; P5 owns E2E/manual tests. A test
  file is not shared between lanes.
* `apps/desktop/src/App.tsx` and `styles.css` are P4 integration files; P2/P3
  must not edit them for convenience.
* P5 may update this specification's acceptance status only after evidence is
  available; it must not mark manual Windows/game rows from mocked tests.

## 7. Acceptance and verification contract

Each ID below must have a deterministic test or a manual evidence row. A green
unit test is not a substitute for a manual Windows/game result.

### Automated acceptance IDs

| ID | Required assertion | Evidence |
| --- | --- | --- |
| FPS-A01 | Fresh startup creates the four declared panel labels with transparent, borderless, always-on-top, taskbar-hidden settings; no visible full-screen `main` overlay exists. | Native mock/command test plus Tauri E2E assertion. |
| FPS-A02 | In `edit`, a point inside an expanded panel is interactive; a point outside every panel is game-forwarding. In `gameplay`, both points are game-forwarding. | Pure hit-region tests over deterministic rectangles and native adapter call assertions. |
| FPS-A03 | Collapsed panel's bounds contain only its header and body is inaccessible; hidden panel has no window/hit region; show/expand restore state. | UI tests and native bounds mock. |
| FPS-A04 | Move handle starts a native drag for the owning panel only; body controls and text inputs do not. Pointer-up commits bounds and raises z-order; cancelled drag restores the prior rectangle. | UI pointer tests and adapter call log. |
| FPS-A05 | Layout snapshots contain integer physical rectangles, monitor ID/work area/DPI, visibility, collapse, expanded bounds, and z-order; reload restores valid state. | Settings/store tests with V2 fixture. |
| FPS-A06 | Negative multi-monitor coordinates, 100/125/150% DPI, missing monitor, too-small monitor, NaN/infinity, and off-screen rectangles produce bounded visible results without exceptions. | Pure normalization/property tests. |
| FPS-A07 | Reset layout uses current primary work area, the four corner defaults, clears stored layout, and removes migration warning. | Settings/native integration test. |
| FPS-A08 | `Ctrl+Shift+I` rescue dispatches once on press, ignores release/repeat, enables visible panels, enters edit, and focuses a recoverable panel. | Mock shortcut backend test. |
| FPS-A09 | Rescue registration failure is nonfatal; an alert and visible `Enter edit mode` control remain available. | Native failure + renderer test. |
| FPS-A10 | Duplicate app shortcuts are rejected before backend mutation; external registration failure preserves the old binding and exposes an actionable error; legacy rescue collision migrates to `Ctrl+Shift+P`. | Shortcut/settings migration tests. |
| FPS-A11 | `Escape` cancels drag/transient UI before leaving edit; in gameplay it is not intercepted. | UI keyboard/focus tests. |
| FPS-A12 | `html`, `body`, `#root`, and the panel shell have no document/body overflow; only a panel's declared content region may scroll. | Computed-style/DOM test at 420×240, 1280×720, 1920×1080, and narrow panel sizes. |
| FPS-A13 | App-wide rescue/mode/layout events synchronize all panel renderers without duplicate actions or stale z-order. | Multi-window event harness test. |

### Manual/external acceptance IDs

| ID | Procedure and expected result | Why it cannot be self-certified |
| --- | --- | --- |
| FPS-M01 | On Windows 10/11, borderless Phasmophobia remains visible behind panels; empty display points and gameplay keyboard input reach the game in gameplay mode. | Requires actual Windows foreground/focus and the game. |
| FPS-M02 | In edit, click every panel, drag each handle, collapse/expand/hide/show, reorder by focusing, and verify only intended panel rectangles intercept input. | Requires native compositor and physical pointer hit-testing. |
| FPS-M03 | Verify always-on-top over borderless fullscreen, Alt-Tab, game minimize/restore, display sleep/resume, and monitor move. | Requires Windows window manager and displays. |
| FPS-M04 | Verify 100/125/150/200% scaling and a negative-coordinate secondary monitor; no panel is lost and reset returns to the current work area. | Requires physical monitor/DPI setup. |
| FPS-M05 | Reserve rescue, intentionally occupy `Ctrl+Shift+I`, launch, observe the warning, and recover through the visible controls; verify no duplicate global action on held keys. | Requires an OS-level shortcut conflict and foreground application. |
| FPS-M06 | Run borderless fullscreen and windowed game modes, record Windows build, game version, displays, DPI, result, and screenshot/log paths. Do not run or claim exclusive DirectX fullscreen support. | Requires external game environment; exclusive mode is explicitly unsupported. |

### Commands and artifacts

The implementation must retain the existing repository checks and add focused
tests to the ordinary commands:

```text
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm test:coverage
pnpm build
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --check
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings
pnpm build:tauri
```

P5 must retain the test output, layout fixture, native command/event log, and
screenshots in the existing test-harness artifact convention. The manual form
must include ID, Windows build, game version/display mode, monitor resolution,
DPI scale, expected, actual, PASS/FAIL, evidence path, tester, and timestamp.

## 8. Self-certification boundary and non-claims

This specification certifies only a design decision and an implementation
contract. It does **not** certify:

* actual Phasmophobia rendering, input, FPS, focus, or anti-cheat behavior;
* Windows 10/11 topmost/transparent/compositor behavior;
* any monitor/DPI transformation on physical hardware;
* borderless fullscreen until FPS-M01–M06 are recorded;
* exclusive DirectX fullscreen, which remains unsupported without injection;
* code signing, installer behavior, deployment, or redistribution rights.

Automated adapter tests must be labelled mocked/deterministic and must not
promote FPS-M01–M06 to PASS. The maximum honest release conclusion while those
rows lack external evidence is `IMPLEMENTATION_COMPLETE` followed by
`AUTOMATED_QA_COMPLETE` and `BLOCKED_MANUAL_GAME_CERTIFICATION`, as defined by
`docs/v1.0-spec-traceability.md`.

