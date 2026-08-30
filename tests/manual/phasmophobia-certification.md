# S12 manual / external certification sheet

This is a runnable evidence sheet, not a PASS report. Every row remains
`NOT_RUN_EXTERNAL_REQUIRED` until a tester records the actual Windows,
Phasmophobia, display, and artifact details; automated jsdom/contract checks
must not be copied into these rows.

## Environment to record before execution

| Field                 | Actual                                   |
| --------------------- | ---------------------------------------- |
| Tester/date           | NOT_RUN                                  |
| Windows version/build | NOT_RUN                                  |
| Phasmophobia version  | NOT_RUN                                  |
| GPU/driver            | NOT_RUN                                  |
| Monitor arrangement   | NOT_RUN                                  |
| Resolution/scale      | NOT_RUN                                  |
| Display mode          | NOT_RUN                                  |
| Harness command       | `pnpm tauri dev --features test-harness` |
| Artifact root         | `artifacts/s12/manual/<run-id>/`         |

## Procedure and evidence

Record `Actual`, `PASS/FAIL`, and an artifact path for each row. Run the
1080p, 1440p, and 4K rows on every supported scale (100%, 125%, 150%) and
record the exact combination in the evidence path.

| ID     | Scenario                   | Expected                                      | Actual  | PASS/FAIL | Evidence | Notes                     |
| ------ | -------------------------- | --------------------------------------------- | ------- | --------- | -------- | ------------------------- |
| TR-605 | Fresh install state        | Defaults load without stale state             | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-606 | Startup                    | Real Tauri window starts                      | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-607 | Journal visible            | Journal renders in native window              | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-608 | Confirm evidence           | Evidence can be confirmed                     | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-609 | Reject evidence            | Evidence can be rejected                      | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-610 | Candidates change          | Candidate count updates                       | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-611 | Select ghost               | Ghost selection is visible                    | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-612 | Reset investigation        | State returns to defaults                     | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-613 | Switch difficulty          | Difficulty switch changes mode                | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-614 | Zero Evidence flow         | Observation mode records evidence             | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-615 | Hunt timer                 | Hunt timer starts                             | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-616 | Hunt stop -> auto cooldown | Cooldown starts after hunt                    | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-617 | Incense timer              | Incense timer starts/stops                    | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-618 | BPM taps                   | BPM taps are accepted                         | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-619 | BPM candidate matching     | BPM result affects candidate view             | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-620 | Map selection              | Local map can be selected                     | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-621 | Marker                     | Map marker is visible/selectable              | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-622 | Change language            | Locale changes and persists                   | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-623 | Change settings            | Settings changes persist                      | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-624 | Reload                     | Reload recovers local state                   | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-625 | Persistence                | State survives relaunch                       | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-626 | Offline execution          | Network disabled run has no remote dependency | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-627 | Window settings IPC        | Native window settings apply                  | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-628 | Graceful shutdown          | Window/process exits cleanly                  | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-629 | Relaunch                   | Relaunch restores expected state              | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-768 | Phasmophobia running       | Game process is running                       | NOT_RUN | NOT_RUN   | NOT_RUN  | External game required    |
| TR-769 | Phasmophobia focused       | Game has focus before shortcut tests          | NOT_RUN | NOT_RUN   | NOT_RUN  | External game required    |
| TR-770 | 1080p                      | Harness/game visible at 1920x1080             | NOT_RUN | NOT_RUN   | NOT_RUN  | Record scale              |
| TR-771 | 1440p                      | Harness/game visible at 2560x1440             | NOT_RUN | NOT_RUN   | NOT_RUN  | Record scale              |
| TR-772 | 4K                         | Harness/game visible at 3840x2160             | NOT_RUN | NOT_RUN   | NOT_RUN  | Record scale              |
| TR-773 | Hunt started               | Harness starts hunt fixture                   | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-774 | Hunt stopped               | Harness stops hunt fixture                    | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-775 | Smudge triggered           | Harness triggers smudge fixture               | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-776 | Keyboard shortcut          | Shortcut reaches harness                      | NOT_RUN | NOT_RUN   | NOT_RUN  | Focus required            |
| TR-777 | Timer tick                 | Timer advances while running                  | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |
| TR-778 | Sleep/resume               | State recovers after sleep/resume             | NOT_RUN | NOT_RUN   | NOT_RUN  | External machine required |

## Visual review rows

Automated visual contract tests verify RGBA diff math and baseline update
discipline. They do not produce native screenshots in this repository; attach
real captures before marking these rows PASS.

| ID             | Golden state                                                                | Viewports/scales                                | Actual  | PASS/FAIL | Evidence |
| -------------- | --------------------------------------------------------------------------- | ----------------------------------------------- | ------- | --------- | -------- |
| TR-630..TR-643 | Journal EN/ES, HUD, evidence, ghost, candidates, timers, BPM, map, settings | 1920x1080, 2560x1440, 3840x2160 at 100/125/150% | NOT_RUN | NOT_RUN   | NOT_RUN  |
| TR-644..TR-649 | Viewport and scale coverage                                                 | All matrix combinations                         | NOT_RUN | NOT_RUN   | NOT_RUN  |
| TR-650         | Diff threshold                                                              | Declared 0.1% pixel / 0.5 mean error            | NOT_RUN | NOT_RUN   | NOT_RUN  |
| TR-651         | Intentional baseline update                                                 | Explicit update command and review              | NOT_RUN | NOT_RUN   | NOT_RUN  |

## Sign-off

Final state: `BLOCKED_MANUAL_GAME_CERTIFICATION` until every applicable row is
executed and reviewed. Do not change a row to PASS without tester/date,
environment, actual result, and a retained screenshot/log/video artifact.
