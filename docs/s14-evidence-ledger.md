# S14 requirement evidence ledger

This ledger is generated from every `TR-###` row in
[`docs/v1.0-spec-traceability.md`](v1.0-spec-traceability.md). Generate the
machine-readable ledger with:

```text
pnpm evidence:s14
```

The default output is the ignored file
`artifacts/s14/evidence-ledger.json`. To create a reviewable snapshot, set
`S14_LEDGER_OUT=docs/s14-evidence-ledger.json` for that run. The collector
must report 807 checklist boxes, 807 trace rows, unique IDs, and sequential
`TR-001` through `TR-807`; a mismatch exits non-zero.

## Record contract

There is exactly one record per trace ID. The generated JSON retains the
normative requirement, source heading/line, classification, dependencies,
criterion, evidence requirement, source status, and the S14 result fields:

| Field                                          | Meaning                                                          | PASS requirement                          |
| ---------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------- |
| `traceId`                                      | Stable `TR-###` identifier                                       | Must match one matrix row only            |
| `requirement`, `sourceHeading`, `sourceLine`   | Requirement provenance                                           | Must remain linked to the source matrix   |
| `classification`                               | `AUTOMATED`, `MANUAL/EXTERNAL`, or `AUTOMATED+MANUAL`            | Determines the evidence boundary          |
| `sourceStatus`                                 | Status copied from the traceability matrix                       | Never treated as proof of completion      |
| `result`                                       | `PASS`, `FAIL`, `BLOCKED`, `NOT_RUN`, or `DEFERRED_NON_BLOCKING` | PASS only from a complete explicit packet |
| `implementationRef`, `testIds`, `commandOrRun` | Reproducible implementation/run details                          | Non-empty in a PASS packet                |
| `coverageOrMeasurement`, `environment`         | Applicable measurement and environment                           | Required where the criterion needs it     |
| `artifactPaths`                                | Retained evidence paths                                          | Non-empty in a PASS packet                |
| `reviewer`, `timestamp`                        | Independent review and time                                      | Non-empty in a PASS packet                |
| `observation`                                  | Actual observed result                                           | Required for human-classified PASS        |

An optional packet is supplied with `S14_EVIDENCE_PACKET` and can be either
`{ "records": [...] }` or a JSON array. Its minimum shape is:

```json
{
  "traceId": "TR-000",
  "result": "PASS",
  "implementationRef": "path/to/file:line",
  "testIds": ["TEST-000"],
  "commandOrRun": ["command or CI run URL"],
  "artifactPaths": ["artifacts/run/report.json"],
  "reviewer": "name or role",
  "timestamp": "2026-08-30T00:00:00Z",
  "observation": "actual observed result"
}
```

The example is intentionally a schema example, not evidence. Automated reports
are catalogued with hashes but never promoted to PASS by filename, exit code,
implementation presence, or a slice addendum. For `MANUAL/EXTERNAL` and
`AUTOMATED+MANUAL` rows, the corresponding manual sheet must also contain a
real observation, evidence path, tester/date, and environment. A missing row
is `BLOCKED`; an existing `NOT_RUN` row is `NOT_RUN`; an incomplete attempted
PASS is `BLOCKED`. Neither may be changed to PASS by a reviewer narrative.

## Source and slice reconciliation

The collector is intentionally source-driven. It inventories committed S11
reports and any present `artifacts/s10` through `artifacts/s13` files, while
leaving row-level mapping to the explicit packet. This avoids confusing an
implementation/test artifact with requirement evidence and keeps S10–S13
automated completion separate from S14 manual gates.

The traceability addendum records the S14 governance materials. The generated
ledger's `source.traceAudit` is the authoritative check for row count,
duplicates, gaps, and ordering at collection time.
