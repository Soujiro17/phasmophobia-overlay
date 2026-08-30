# Phasmo Overlay v1.0 release decision

Template only. Complete against a versioned commit and retained evidence
packet. Do not sign, publish, or call this document a release report until all
required gates are independently reviewed.

## Candidate identity

| Field                 | Value                                |
| --------------------- | ------------------------------------ |
| Candidate version/tag | `TBD`                                |
| Commit SHA            | `TBD`                                |
| Decision date         | `TBD`                                |
| Decision owner        | `TBD`                                |
| Evidence ledger       | `artifacts/s14/evidence-ledger.json` |
| Defect ledger/review  | `docs/s14-defect-ledger.md` / `TBD`  |

## Gate decision

Use only `PASS`, `FAIL`, `BLOCKED`, or `NOT_RUN`. `DEFERRED_NON_BLOCKING` is
valid only for §29 rows and cannot satisfy a P0 gate.

| Gate                                       | Trace IDs / evidence                                               | Result    | Reviewer / date | Notes                                                 |
| ------------------------------------------ | ------------------------------------------------------------------ | --------- | --------------- | ----------------------------------------------------- |
| Trace row reconciliation                   | `TR-001`–`TR-807`, collector audit                                 | `NOT_RUN` | `TBD`           |                                                       |
| Automated unit/integration/property suites | `TR-002`, `TR-003`, `TR-072`, `TR-154`–`TR-175`, `TR-791`–`TR-793` | `NOT_RUN` | `TBD`           | Attach exact run and report                           |
| Coverage and static quality thresholds     | `TR-006`–`TR-022`, `TR-799`                                        | `NOT_RUN` | `TBD`           | Numeric measurements required                         |
| Renderer/native E2E and visual evidence    | `TR-004`, `TR-427`–`TR-430`, `TR-630`–`TR-651`, `TR-794`–`TR-796`  | `NOT_RUN` | `TBD`           | Native/display observations required where classified |
| Offline/security/performance               | `TR-026`, `TR-550`–`TR-604`, `TR-797`–`TR-798`, `TR-802`           | `NOT_RUN` | `TBD`           | Respect report limitations                            |
| Windows certification                      | `TR-030`–`TR-049`, `TR-501`, `TR-778`, `TR-800`                    | `BLOCKED` | `TBD`           | No human observation may be inferred                  |
| Phasmophobia certification                 | `TR-032`–`TR-043`, `TR-768`–`TR-778`, `TR-803`                     | `BLOCKED` | `TBD`           | Game/version/focus/display evidence required          |
| Installer clean-machine and upgrade        | `TR-025`, `TR-727`–`TR-758`, `TR-801`                              | `BLOCKED` | `TBD`           | Clean machine/VM evidence required                    |
| Signing and updater verification           | `TR-028`, `TR-751`–`TR-753`                                        | `BLOCKED` | `TBD`           | Trusted external verification required                |
| Asset/data rights                          | `TR-084`, `TR-783`                                                 | `BLOCKED` | `TBD`           | Rights evidence required                              |
| S1/S2 defect review                        | `TR-024`, `TR-804`–`TR-805`                                        | `BLOCKED` | `TBD`           | Missing ledger is not zero                            |
| Release artifact and QA archive            | `TR-029`, `TR-806`–`TR-807`                                        | `NOT_RUN` | `TBD`           | Retention path required                               |

## Allowed conclusion

Select exactly one after reconciling every P0 row:

```text
IMPLEMENTATION_COMPLETE
AUTOMATED_QA_COMPLETE
BLOCKED_MANUAL_GAME_CERTIFICATION
```

The three-line sequence above is the maximum conclusion while any required
manual/external observation is missing. `PRODUCTION_READY` is permitted only
when every applicable P0 ledger row is PASS, the defect gate is reviewed with
open S1/S2 counts equal to zero, clean-machine installer evidence exists, and
signing/permissions/game certification are independently evidenced. Never
replace `BLOCKED` or `NOT_RUN` with PASS because an automated check is green.

## Approval

| Role                              | Name                        | Signature/date | Evidence reviewed |
| --------------------------------- | --------------------------- | -------------- | ----------------- |
| QA reviewer                       | `TBD`                       | `TBD`          | `TBD`             |
| Release owner                     | `TBD`                       | `TBD`          | `TBD`             |
| Signing authority (if applicable) | `NOT_RUN_EXTERNAL_REQUIRED` | `TBD`          | `TBD`             |
