# ADR S15: Deferred and non-blocking roadmap

- Status: `DEFERRED_NON_BLOCKING`
- Decision owner: S15 Deferred/non-blocking
- Scope: only the nine unchecked rows in checklist §29, “Features que NO bloquean v1”
- Source mapping: `docs/v1.0-spec-traceability.md`, `TR-759` through `TR-767`

## Decision

The §29 items below remain future roadmap work. They are intentionally excluded from
v1 release gating because the v1 contract covers the core offline overlay, journal,
timers, BPM, maps, settings, and release certification; none of these deferred
enhancements is required to certify that core scope. This decision does not defer or
reclassify any P0 row outside §29.

The register is a governance record, not a product implementation. Every row remains
`DEFERRED_NON_BLOCKING`; no row may be reported as a v1 PASS. Promotion requires a
new decision record, an explicit scope/priority decision, implementation ownership,
and reproducible evidence linked to the trace ID.

## Deferred register

| Trace ID | Scope                      | Priority     | Checklist item                        | Why excluded from v1 release gates                                                                                                                        | Future decision/evidence path                                                                                                                                                                                        | v1 gate status                 |
| -------- | -------------------------- | ------------ | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| TR-759   | Voice commands             | P1           | Speech-to-text local.                 | Voice input is an optional interaction enhancement; core evidence and navigation remain usable without it.                                                | Run a local/offline STT and intent-parser spike; decide on supported languages, privacy, latency, false activations, and fallback controls; retain benchmark and manual usability evidence.                          | EXCLUDED_FROM_V1_RELEASE_GATES |
| TR-760   | Voice commands             | P1           | Evidence commands.                    | Evidence selection is available through the v1 journal UI; voice commands add convenience but are not required for the investigation workflow.            | After the STT decision, define the command grammar and confirmation model; collect intent-accuracy, ambiguity, keyboard/UI parity, and accessibility evidence before prioritizing.                                   | EXCLUDED_FROM_V1_RELEASE_GATES |
| TR-761   | Voice commands             | P1           | Timer commands.                       | Timer operation through the v1 UI and shortcuts is sufficient for release; voice control is additive.                                                     | Reuse the approved voice command substrate; specify timer state/confirmation semantics and retain deterministic command tests plus manual focus/false-trigger evidence.                                              | EXCLUDED_FROM_V1_RELEASE_GATES |
| TR-762   | Voice commands             | P1           | Map commands.                         | Map selection and markers remain available through the v1 map UI; voice control is additive.                                                              | Reuse the approved voice command substrate; define map/marker intents and retain parser, localization, keyboard-parity, and manual usability evidence.                                                               | EXCLUDED_FROM_V1_RELEASE_GATES |
| TR-763   | Shared Journal             | V2           | Backend.                              | A shared backend expands v1 scope into service operations, identity, privacy, and availability concerns that are not needed for local-first v1.           | Create a V2 architecture ADR covering ownership, auth, privacy, retention, cost, and offline behavior; require threat-model, API-contract, deployment, and operational evidence before approval.                     | EXCLUDED_FROM_V1_RELEASE_GATES |
| TR-764   | Shared Journal             | V2           | WebSocket sync.                       | Realtime synchronization depends on the deferred shared-journal backend and introduces conflict/reconnect behavior outside the v1 local journal contract. | Gate behind the backend ADR; define conflict resolution, ordering, reconnect, versioning, and authorization; retain protocol, property, offline/online E2E, and load evidence.                                       | EXCLUDED_FROM_V1_RELEASE_GATES |
| TR-765   | Automatic Hunt Detection   | Experimental | Audio recognition.                    | Automatic detection is an unvalidated heuristic and is not required when users can control the hunt timer directly.                                       | Run a consented feasibility spike with representative audio; decide on precision/recall, false-positive handling, CPU/latency, privacy, and manual override; retain dataset provenance and test results.             | EXCLUDED_FROM_V1_RELEASE_GATES |
| TR-766   | Automatic Smudge Detection | Experimental | Inferencia/telemetría.                | Inference/telemetry has unresolved accuracy, privacy, and integration implications and is not required for manual smudge/timer operation.                 | Define whether supported signals exist and whether telemetry is acceptable; require a privacy/security review, labeled-evaluation results, resource measurements, and a manual fallback before any product decision. | EXCLUDED_FROM_V1_RELEASE_GATES |
| TR-767   | Automatic player position  | Experimental | Sólo si existe integración soportada. | No supported integration is established; position tracking must not be inferred or added to v1 without an approved external contract.                     | First verify a supported, permitted integration and its licensing/anti-cheat/privacy constraints; only then issue an ADR with a mockable contract, failure behavior, and manual Windows/game evidence.               | EXCLUDED_FROM_V1_RELEASE_GATES |

## Promotion and evidence rule

The validation command `pnpm check:s15-deferred` derives the deferred set from the
source checklist and verifies that this register and the traceability matrix contain
the same nine trace IDs and source items. It also requires every traceability row to
remain `DEFERRED_NON_BLOCKING` and every register row to remain excluded from v1
release gates. A future promotion must update the source-of-truth traceability row,
this decision record, and the evidence packet together; adding implementation alone
does not authorize a v1 gate change.
