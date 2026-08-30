# S13 CI/CD and release contract

This slice supplies repeatable quality gates and release evidence plumbing. It does not sign binaries, publish a GitHub Release, validate a clean machine, or claim Windows/game hardware certification.

## Pull requests and `main`

`.github/workflows/ci.yml` installs the pinned pnpm version from `package.json` using a frozen lockfile, then runs content validation, typecheck, lint, formatting, unit/coverage, dependency-cycle, offline/security/performance, renderer E2E, visual regression, production harness exclusion, and the production frontend build. Rust formatting, tests, and clippy run independently; all jobs retain `artifacts/` for 14 days even when a preceding check fails. Coverage and formatting thresholds remain the repository's declared gates: a local failure is a failure, never an implicit PASS.

The Windows shell job is a build prerequisite only. Native Tauri E2E, clean-machine install/upgrade/uninstall, game/display behavior, and signing remain manual/external gates recorded in `tests/manual/` with tester, environment, date, result, and evidence paths.

## Tag release workflow

`.github/workflows/release.yml` runs only for `v*` tags or an explicit `workflow_dispatch`. It verifies that the desktop package, Cargo package, and tag share one SemVer version; installs from the lockfile; creates a static CycloneDX SBOM and dependency-audit report; generates deterministic release notes, provenance metadata, and SHA-256 checksums; and builds an NSIS bundle on Windows. Build and metadata artifacts are retained for 30 days.

The workflow intentionally stops short of public distribution. Signature verification runs `S13_SIGNATURE_COMMAND` only when an operator supplies a trusted, pre-existing verifier and public-key configuration; with no command it records `NOT_RUN_EXTERNAL_REQUIRED`. No workflow step creates keys, prints secrets, uploads a public release, or turns a missing signature into PASS.

Local commands:

```text
RELEASE_TAG=v1.0.0 pnpm release:semver
pnpm release:sbom
pnpm release:notes
pnpm release:provenance
pnpm release:checksums
pnpm release:manifest
pnpm release:signature
```

Reports are written below the ignored `artifacts/s13/` directory. The SBOM is a deterministic lockfile-bound component inventory; advisory and license scans are explicitly `NOT_RUN_NETWORK_DISABLED` or `NOT_RUN_EXTERNAL_REQUIRED` until the release environment runs its approved scanners.

## External/manual gate sheet

Before distribution, attach evidence for Windows signing, updater signing, clean-machine install, upgrade, uninstall, native Tauri/game/display operation, and final GitHub Release/update-manifest review. A successful metadata job is not evidence for any of these gates.
