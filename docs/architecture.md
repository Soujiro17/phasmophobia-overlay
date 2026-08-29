# Architecture baseline

The repository is a pnpm workspace with one desktop application (`apps/desktop`), an intentionally
minimal Tauri 2 shell (`apps/desktop/src-tauri`), and package boundaries under `packages/`. Package
entry points are public and are checked by `tests/integration/workspace-imports.test.ts`.

The foundation shell owns no game data, assets, timers, maps, candidate rules, overlay window
behavior, or global shortcuts. Those are subsequent slices in `docs/v1.0-spec-traceability.md`.

The package graph is guarded by `scripts/check-critical-cycles.mjs`; package dependencies must remain
acyclic. The Rust crate forbids unsafe code and uses Tauri's default capability set only.

## S0 traceability evidence map

The S0 checklist rows in `docs/v1.0-spec-traceability.md` are individually preserved; their current
implementation references are grouped here only as a navigation aid:

| Trace IDs     | Implementation/configuration                                                                                                              | Verification                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| TR-050–TR-054 | `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/tauri.conf.json`, `package.json`, `pnpm-workspace.yaml`, `apps/desktop/src`  | `pnpm typecheck`, `pnpm build`, `cargo test`                                                            |
| TR-055–TR-061 | `eslint.config.mjs`, `prettier.config.mjs`, `vitest.config.ts`, `tests/`, `package.json`, `package.json` WebDriverIO service dependencies | `pnpm lint`, `pnpm format:check`, `pnpm test`, `pnpm test:coverage`                                     |
| TR-062–TR-064 | `apps/desktop/src-tauri/Cargo.toml`, `.github/workflows/ci.yml`, `docs/testing.md`                                                        | `cargo fmt --check`, `cargo test`, `cargo clippy`; `cargo-llvm-cov` remains a later coverage-slice tool |
| TR-065–TR-070 | `tsconfig.base.json`, `.github/workflows/ci.yml`, `.editorconfig`, `package.json`, `pnpm-lock.yaml`                                       | `pnpm typecheck`, frozen install, CI workflow, lockfile audit                                           |
| TR-071–TR-077 | `package.json` scripts, `tests/integration/workspace-imports.test.ts`, `scripts/check-critical-cycles.mjs`, `.github/workflows/ci.yml`    | `pnpm build`, `pnpm test`, `pnpm check:cycles`, CI failure-on-error commands                            |

The range notation above does not collapse checklist items: each ID still has its own row and must
receive its own PASS evidence packet in the traceability matrix.
