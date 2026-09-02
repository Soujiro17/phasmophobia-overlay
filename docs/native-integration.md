# Native integration contract (S9)

This document records the implementation evidence for the S9 native seams. It is
an integration contract, not a certification report: the repository does not
self-certify Windows, Phasmophobia, display, focus, or global shortcut behavior.

## Ownership and IPC

The renderer imports the contracts from `apps/desktop/src/native/index.ts` and
injects Tauri's `invoke` implementation at the application composition root.
Keeping `Invoke`, `OverlayWindowAdapter`, `OverlayPositionAdapter`, and
`ShortcutBackend` injectable makes unit tests independent of a running desktop
window or operating-system shortcut registrar.

The desktop composition root creates `TauriOverlayWindowAdapter` from Tauri's
`invoke` function only when `__TAURI_INTERNALS__` is present, then injects its
`OverlayWindowController` into the renderer. Browser development and tests
therefore remain offline and do not attempt native IPC, while the native
window starts in the compact HUD view.

| Renderer operation | Tauri command/event                               | Evidence                                                     |
| ------------------ | ------------------------------------------------- | ------------------------------------------------------------ |
| Show/hide          | `overlay_show` / `overlay_hide`                   | `tests/native/window-manager.test.ts`                        |
| Always on top      | `overlay_set_always_on_top`                       | `tests/native/window-manager.test.ts`                        |
| Click-through      | `overlay_set_click_through`                       | `tests/native/window-manager.test.ts`                        |
| Opacity            | `overlay_set_opacity` → `overlay-opacity-changed` | `tests/native/window-manager.test.ts`; Rust validation tests |
| Position/reset     | `overlay_set_position` / `overlay_reset_position` | `tests/native/window-manager.test.ts`                        |
| Borderless drag    | `overlay_start_dragging`                          | `tests/native/window-manager.test.ts`; Windows manual check  |

Tauri 2 has no cross-platform native opacity setter in this baseline. The
validated opacity command emits an event so the renderer can apply CSS opacity;
this is an explicit seam and must not be described as OS-level opacity until a
platform-specific implementation and test are selected.

## State and persistence

`OverlayWindowController` owns transient visibility, interaction, always-on-top,
and opacity state. `OverlayPositionStore` is the persistence hook for the last
position and reset-to-center behavior. `ShortcutBindingStore` is the persistence
hook for shortcut settings; `GlobalShortcutService.restoreDefaults` clears both
the runtime registrations and persisted bindings. Store implementations belong
to a later data/settings slice and must validate their serialized payload at the
runtime boundary.

`OverlayTrayAdapter` and `connectTrayReset` provide the tray/reset hook without
coupling the domain-facing code to a Tauri tray implementation. The baseline
does not enable a tray plugin or claim a rendered tray icon; a later native
integration can supply the adapter and dispose the returned subscription.
The compact HUD starts in interactive Edit mode, keeps the native window
always-on-top, and provides an explicit button to enter or leave click-through
Overlay mode. While Phasmophobia has focus, pressing `Alt` toggles Edit mode
so the cursor can be used on the panels without refocusing the overlay. The
desktop shell listens for the modifier natively because the global-shortcut
plugin does not accept modifier-only accelerators; key-repeat is suppressed and
the event is forwarded only to the hidden controller renderer. `Ctrl+Shift+I`
remains the scoped rescue shortcut for recovering pointer interaction. It is
registered through Tauri's global-shortcut plugin, restores pointer events and
focus, and emits `overlay-interaction-rescue` so the renderer updates its mode
state. Registration errors are nonfatal, shown in actionable Spanish, and
leave the visible Edit-mode controls available.

The service normalizes shortcut strings to trimmed uppercase, rejects empty
values, detects duplicate assignments before touching the backend, registers a
replacement before releasing the old assignment, and dispatches only through a
registered action handler. Backend registration errors leave the prior binding
untouched when remapping fails.

## Tauri configuration

The `main` window is explicitly configured as borderless (`decorations: false`),
transparent, always-on-top, and resizable. The Rust command list is registered in
`apps/desktop/src-tauri/src/main.rs`; the command handlers are deliberately
small adapters around Tauri's window API. `overlay_start_dragging` delegates to
the native Tauri drag operation. The rescue shortcut is best-effort: Windows or
another application may reserve the combination, in which case startup
continues in interactive Edit mode and the renderer reports the registration
error. The window is configured transparent, borderless, visible, focused, and
always-on-top; click-through is only enabled after the player explicitly
selects Overlay mode.

## Manual Windows procedure

Run `pnpm tauri dev` on Windows, then start Phasmophobia in a supported
borderless/windowed mode. Confirm the compact HUD is visible above the game.

1. On a fresh launch, confirm the overlay is in Edit mode, accepts clicks, and
   remains always-on-top. If rescue registration fails, confirm the Spanish
   banner explains that the visible mode button is the recovery path.
1. Click `Overlay mode` to explicitly enable click-through. Confirm game input
   passes through the HUD, then press `Alt` and click a panel control. Press
   `Alt` again to return to click-through; `Ctrl+Shift+I` remains the recovery
   path if the modifier listener is unavailable.
1. Click the visible `Drag to move` handle and drag the borderless overlay to a
   new location. Confirm the native window moves with the pointer.
1. Confirm controls are clickable again and the HUD remains topmost in Edit
   mode.
1. At 420x240 and at a narrower test window, verify the HUD's own scroll area
   reaches all timer/BPM controls and devtools report no document/body
   horizontal or vertical overflow.
1. Run the same checks with the game in borderless/windowed mode. OS-exclusive
   fullscreen is unsupported without injection and is outside this integration
   contract.

Record Windows version/build, display scale, game display mode, shortcut result,
drag result, and any registration error. Do not mark manual certification rows
PASS from automated tests; this repository cannot self-certify Windows, focus,
DPI transforms, or Phasmophobia compatibility.

## Traceability evidence

The following checklist rows are covered by the source and tests in this commit:

- §14 automated: TR-421–TR-426 (mocked adapter, visibility, click-through,
  always-on-top, persistence, reset and finite-coordinate position handling).
- §15 automated: TR-440–TR-457 (actions, configurable bindings, duplicate
  detection, persistence hooks, mock backend registration/unregistration,
  remapping, conflict handling, and dispatch).
- §14 manual: TR-431–TR-439 remain `NOT_STARTED_EXTERNAL_REQUIRED`.
- §15 manual: TR-458–TR-462 remain `NOT_STARTED_EXTERNAL_REQUIRED`.

Rows for DPI transformations and Tauri E2E (TR-427–TR-430) require a running
desktop harness and Windows display evidence; they are not promoted by seam
unit tests. The traceability table's status values remain authoritative; this
list identifies evidence paths without claiming manual or E2E completion.

## Downstream integration notes

- S1/S3 data and candidate slices may persist `OverlayPosition` and shortcut
  records through their own validated stores; they must not reach into Tauri.
- S8 UI calls `OverlayWindowController` and maps shortcut actions to feature
  commands; it owns no native window API calls.
- S12 QA should run `pnpm test:coverage`, Cargo checks, the Tauri E2E harness,
  and the manual form below on a clean Windows machine with Phasmophobia.
