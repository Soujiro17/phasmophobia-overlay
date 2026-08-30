# S14 defect ledger schema

This is a schema/template, not a declaration that the project has zero bugs.
An empty ledger or an unreviewed ledger is `BLOCKED` for release. Record one
row per distinct defect and retain links to the reproducer, fix, and retest.

## Required fields

| Field                       | Required value/format                                                   |
| --------------------------- | ----------------------------------------------------------------------- |
| `defectId`                  | Stable ID such as `BUG-0001`                                            |
| `title`                     | Short, actionable summary                                               |
| `severity`                  | `S1`, `S2`, `S3`, or `S4`                                               |
| `state`                     | `OPEN`, `IN_PROGRESS`, `FIXED_AWAITING_RETEST`, `CLOSED`, or `WONT_FIX` |
| `traceIds`                  | One or more `TR-###` IDs, or `UNMAPPED` with a reason                   |
| `environment`               | OS/build/game/display/device context, or `NOT_RUN`                      |
| `stepsToReproduce`          | Deterministic steps, or `NOT_RUN`                                       |
| `expected` / `actual`       | Observable expected and actual behavior                                 |
| `evidencePath`              | Screenshot/video/log/repro artifact, or `NOT_RUN`                       |
| `owner`                     | Named owner/role                                                        |
| `disposition`               | Fix commit/PR, accepted risk, or `NOT_RUN`                              |
| `retestResult`              | `PASS`, `FAIL`, or `NOT_RUN` plus date and evidence                     |
| `reportedBy` / `reportedAt` | Reporter and timestamp                                                  |
| `reviewer` / `reviewedAt`   | Independent triage review                                               |

## Release query

The release decision must calculate, from the reviewed ledger (not prose):

```text
openS1 = count(severity == S1 and state not in {CLOSED, WONT_FIX})
openS2 = count(severity == S2 and state not in {CLOSED, WONT_FIX})
```

`openS1 == 0` and `openS2 == 0` are necessary but not sufficient for release.
If the ledger is absent, malformed, stale, or not independently reviewed, the
defect gate is `BLOCKED`, not zero. `WONT_FIX` for S1/S2 requires an explicit
approved risk decision and does not silently satisfy the gate.

## Blank entry template

```yaml
- defectId: BUG-0001
  title: ""
  severity: S2
  state: OPEN
  traceIds: [TR-000]
  environment: NOT_RUN
  stepsToReproduce: NOT_RUN
  expected: ""
  actual: ""
  evidencePath: NOT_RUN
  owner: ""
  disposition: NOT_RUN
  retestResult: NOT_RUN
  reportedBy: ""
  reportedAt: ""
  reviewer: ""
  reviewedAt: ""
```
