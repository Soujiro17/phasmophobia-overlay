# Native window and shortcut certification template

Status: `NOT_RUN` — external/manual certification required. This file contains
no PASS claims. Complete one row per scenario on the target Windows build with
Phasmophobia installed, then attach screenshots/video/logs and tester/date.

Environment (required): Windows version: ______ Phasmophobia version: ______  
Display/GPU/DPI: ______ Overlay build/commit: ______ Tester/date: ______

Recovery and drag procedure: launch with `pnpm tauri dev`, focus Phasmophobia,
press `Ctrl+Shift+I` to rescue pointer interaction, click `Drag to move` and
reposition the borderless window, then click `Overlay mode` to return
click-through. Repeat the rescue shortcut and click a HUD control to verify it
is reversible; `Escape` is only a renderer-local fallback when the overlay owns
keyboard focus. If another application owns `Ctrl+Shift+I`, startup continues
but the shortcut is unavailable and the registration error must be recorded.

| Trace ID | Scenario                          | Expected observation                              | Actual observation | Result (`NOT_RUN`/`PASS`/`FAIL`) | Evidence path |
| -------- | --------------------------------- | ------------------------------------------------- | ------------------ | -------------------------------- | ------------- |
| TR-431   | Always-on-top over Phasmophobia   | Overlay remains above the game                    |                    | NOT_RUN                          |               |
| TR-432   | Click-through sends mouse to game | Game receives mouse input                         |                    | NOT_RUN                          |               |
| TR-433   | Click-through keyboard focus      | Overlay does not steal keyboard focus             |                    | NOT_RUN                          |               |
| TR-434   | Interactive mode                  | Overlay receives clicks                           |                    | NOT_RUN                          |               |
| TR-435   | Toggle interactive/click-through  | Switching does not block mouse                    |                    | NOT_RUN                          |               |
| TR-436   | Borderless fullscreen             | Overlay remains usable over borderless game       |                    | NOT_RUN                          |               |
| TR-437   | Alt-tab                           | Overlay/game focus transitions correctly          |                    | NOT_RUN                          |               |
| TR-438   | Minimize game                     | Overlay follows the expected minimized state      |                    | NOT_RUN                          |               |
| TR-439   | Restore game                      | Overlay restores with the expected position/state |                    | NOT_RUN                          |               |
| TR-458   | Shortcut while game focused       | Configured action dispatches                      |                    | NOT_RUN                          |               |
| TR-459   | Shortcut in borderless mode       | Configured action dispatches                      |                    | NOT_RUN                          |               |
| TR-460   | Single key press                  | Action does not fire twice                        |                    | NOT_RUN                          |               |
| TR-461   | Key held                          | No accidental repeated actions                    |                    | NOT_RUN                          |               |
| TR-462   | Common game controls              | No interference with normal controls              |                    | NOT_RUN                          |               |

Certification requires external evidence; code signing, clean-machine installer
validation, Windows/Phasmophobia compatibility, redistributed-asset permissions,
and absence of open S1/S2 bugs cannot be self-certified from this repository.
