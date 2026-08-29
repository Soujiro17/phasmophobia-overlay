# Domain model contract (S2)

The public contract is exported from `@phasmo/domain` (`packages/domain/src/index.ts`). Every
runtime schema is a strict Zod object and every parser accepts `unknown`, returning a typed model or
throwing `DomainValidationError` with an entity name and structured issue paths.

This implementation covers traceability rows TR-153–TR-175 (domain entities, no-`any`, exhaustive
handling, and runtime boundary validation); each row remains individually auditable in the main
traceability matrix.

## Public entities

`Ghost`, `Evidence`, `GhostSpeed`, `HuntSanity`, `GhostBehavior`, `GhostTell`, `GhostTest`,
`GhostAbility`, `Difficulty`, `Investigation`, `Map`, `MapFloor`, `MapMarker`, `Timer`,
`BpmMeasurement`, `AppSettings`, `OverlaySettings`, `HotkeySettings`, and `ContentVersion` are
exported types with matching schemas. `GameMechanics` is also exported because the S3
`PhasmoDataProvider` contract consumes it.

Cross-cutting invariants currently enforced at the boundary:

- localized text has non-empty `en` and `es` values;
- IDs are non-empty and each ID list is unique;
- ghost speed and hunt-sanity ranges have `min <= max` and bounded sanity percentages;
- map marker coordinates are normalized to `0..1`;
- timer lifecycle fields agree with status (`startedAt` and `pausedAt`);
- settings are schema version `1`, scales are `0.8..1.5`, opacity is `0..1`, and hotkeys are unique;
- content checksums are 64-character hexadecimal SHA-256 values.

## Downstream usage

- S1 content normalization should produce objects accepted by the corresponding schemas before
  writing a local snapshot.
- S3 `LocalDataProvider` should call the parsers at its file boundary and surface
  `DomainValidationError` as a typed provider error; it should not expose raw payloads to React.
- S4 CandidateEngine can consume `EvidenceState`, `Investigation`, `Ghost`, `Difficulty`, speed, and
  sanity types without importing Zod internals; `cycleEvidenceState` is exhaustive and deterministic.
- S9/S12 may use `AppSettings`, `OverlaySettings`, `HotkeySettings`, and `ContentVersion` as IPC and
  persistence contracts; unknown keys must be rejected before crossing those boundaries.

The model intentionally does not contain content snapshots, sync logic, provider implementations,
candidate rules, UI behavior, native behavior, timers, BPM algorithms, maps assets, or external
certification.
