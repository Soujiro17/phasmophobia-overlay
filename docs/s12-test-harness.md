# S12 test harness and verification contract

S12 adds test infrastructure only. Product behavior remains in the existing
S8-S11 modules; the renderer harness is a development-only metadata seam and
the native commands compile only with Cargo feature `test-harness`.

## Commands

| Command                          | Purpose                                           | Claim boundary                                                              |
| -------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------- |
| `pnpm e2e:renderer`              | jsdom renderer E2E and contract tests             | Automated renderer behavior; not native Windows                             |
| `pnpm e2e:native`                | Native adapter contract plus optional real runner | `CONTRACT_PASS_NATIVE_NOT_RUN` unless `S12_TAURI_E2E_COMMAND` is configured |
| `pnpm visual:regression`         | RGBA diff and golden update discipline            | Diff contract; real screenshots require a capture driver                    |
| `pnpm harness:verify-production` | Production build then scan for harness markers    | Release output contains no renderer/native harness markers                  |

## Harness guard

The renderer entrypoint dynamically imports `test-harness/renderer.ts` only
when Vite reports `DEV` and the dev URL explicitly includes
`?test-harness=1`. The native test commands are
behind `--features test-harness`; the default Cargo build does not register
them. `scripts/verify-harness-exclusion.mjs` scans every production bundle
file for the marker contract and fails on a match.

The harness exposes only `window.__PHASMO_TEST_HARNESS__` metadata, scenario
selection, viewport matrix (1920x1080, 2560x1440, 3840x2160), and scale matrix
(100%, 125%, 150%). It does not mutate application state or expose a production
toggle.

## Artifacts and visual regression

All runners write under ignored `artifacts/s12/` and use explicit statuses.
`HarnessArtifactCollector` distinguishes `captured`, `failed`, and `not-run`.
Visual comparisons use RGBA buffers with a default maximum of 0.1% different
pixels and 0.5 mean absolute channel error; missing baselines fail unless the
caller explicitly requests update mode. Intentional baseline updates therefore
remain reviewable instead of silently overwriting goldens.

## Native and manual boundary

The adapter contract tests validate stable IPC command names and payloads. A
real Tauri/Windows run is intentionally not claimed on this host: set
`S12_TAURI_E2E_COMMAND` to a configured Windows runner to execute it. Focus,
Phasmophobia integration, display modes, sleep/resume, and real screenshot
capture remain `NOT_RUN_EXTERNAL_REQUIRED` in
`tests/manual/phasmophobia-certification.md` until a tester records actual
environment, result, date, and retained evidence.
