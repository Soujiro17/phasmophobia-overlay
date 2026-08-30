# Windows manual certification sheet

Template for a tester on each supported Windows environment. This sheet
contains no results. Every row starts `NOT_RUN`; a missing observation is
`BLOCKED` or `NOT_RUN`, never PASS. Do not substitute jsdom, source inspection,
or a local non-native build for these observations.

## Environment

| Field                         | Actual                           |
| ----------------------------- | -------------------------------- |
| Tester/date                   | NOT_RUN                          |
| Windows edition/version/build | NOT_RUN                          |
| Architecture                  | NOT_RUN                          |
| GPU/driver                    | NOT_RUN                          |
| Monitor arrangement           | NOT_RUN                          |
| Resolution and scale          | NOT_RUN                          |
| Overlay build/commit          | NOT_RUN                          |
| Installer/package hash        | NOT_RUN                          |
| Evidence root                 | `artifacts/s14/manual/<run-id>/` |

## Procedure and results

Record exact actual observation, result, and retained artifact path. Run each
display row at every supported scale (100%, 125%, 150%) and include the
combination in the evidence path.

| Trace ID | Scenario                        | Expected observation                         | Actual observation | Result  | Evidence path | Notes |
| -------- | ------------------------------- | -------------------------------------------- | ------------------ | ------- | ------------- | ----- |
| TR-030   | Windows 10 x64                  | Supported OS runs the candidate              | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-031   | Windows 11 x64                  | Supported OS runs the candidate              | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-033   | Borderless fullscreen           | Overlay remains usable                       | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-034   | No exclusive fullscreen promise | UI does not claim unsupported mode           | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-035   | Transparent window              | Window is transparent over game              | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-036   | Always on top                   | Overlay remains above game                   | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-037   | Click-through                   | Mouse reaches underlying app                 | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-038   | Interactive mode                | Overlay receives intended clicks             | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-039   | Toggle interaction              | Toggle is reversible                         | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-040   | Global hotkey                   | Hotkey dispatches once                       | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-041   | Multi-monitor                   | Position remains correct across monitors     | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-042   | DPI/scale                       | Layout remains usable at declared scales     | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-043   | Window resize                   | Resize behavior is correct                   | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-044   | Position persistence            | Position survives relaunch                   | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-045   | Reset position                  | Reset returns to expected location           | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-046   | System tray                     | Tray action is available and correct         | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-047   | Reset overlay position          | Reset action is reversible                   | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-501   | Display mode setting            | Selected mode persists and behaves correctly | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-778   | Sleep/resume                    | State recovers after resume                  | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-800   | Windows build                   | Candidate builds/runs on Windows             | NOT_RUN            | NOT_RUN | NOT_RUN       |       |

## Sign-off

Tester: `NOT_RUN` Reviewer: `NOT_RUN` Date: `NOT_RUN`

Do not sign or mark PASS from this repository. The coordinator records the
result only after reviewing the actual machine evidence.
