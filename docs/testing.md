# Testing baseline

Run from the repository root:

| Check            | Command                                                                                                      | Contract                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| TypeScript       | `pnpm typecheck`                                                                                             | Strict TypeScript; errors fail the command     |
| ESLint           | `pnpm lint`                                                                                                  | Zero errors and zero warnings                  |
| Formatting       | `pnpm format:check`                                                                                          | Prettier check must pass                       |
| Unit/integration | `pnpm test`                                                                                                  | Vitest exits 0                                 |
| Coverage         | `pnpm test:coverage`                                                                                         | Lines/statements/functions ≥95%; branches ≥90% |
| Workspace cycles | `pnpm check:cycles`                                                                                          | No critical package cycle                      |
| Frontend build   | `pnpm build`                                                                                                 | Vite production build exits 0                  |
| Rust format      | `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --check`                                        | No diff                                        |
| Rust tests       | `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml`                                               | Cargo exits 0                                  |
| Rust lint        | `cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings` | No warnings                                    |
| Tauri shell      | `pnpm build:tauri`                                                                                           | Runs where host dependencies/tooling permit    |

Coverage thresholds are enforced by Vitest's V8 provider. No placeholder coverage files or PASS
claims are checked in. Native Windows E2E, Phasmophobia certification, signing, clean-machine
installer validation, and later feature-slice tests are intentionally outside S0.
