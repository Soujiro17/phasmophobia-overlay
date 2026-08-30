# Signing and update verification sheet

External authority/template only. This file never generates keys, signs
artifacts, or treats an absent verifier as success. A missing certificate,
trusted chain, or observed result remains `BLOCKED`/`NOT_RUN`.

## Candidate and authority

| Field                          | Actual                                   |
| ------------------------------ | ---------------------------------------- |
| Tester/date                    | NOT_RUN                                  |
| Candidate version/tag/commit   | NOT_RUN                                  |
| Artifact path and SHA-256      | NOT_RUN                                  |
| Signing authority/key identity | NOT_RUN                                  |
| Certificate thumbprint/expiry  | NOT_RUN                                  |
| Trusted root/chain policy      | NOT_RUN                                  |
| Verification tool/version      | NOT_RUN                                  |
| Evidence root                  | `artifacts/s14/manual/signing/<run-id>/` |

## Procedure and results

Record the exact verifier command and output as retained evidence. Redact
private material; do not copy secrets into this sheet.

| Trace ID | Scenario                      | Expected observation                      | Actual observation | Result  | Evidence path | Notes |
| -------- | ----------------------------- | ----------------------------------------- | ------------------ | ------- | ------------- | ----- |
| TR-028   | Public distribution signature | Candidate is signed by approved authority | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-751   | Code signing                  | Windows signature validates               | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-752   | Auto updater                  | Update payload signature validates        | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-753   | Signature validation          | Invalid/tampered payload is rejected      | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-800   | Windows build trust           | Build identity matches candidate          | NOT_RUN            | NOT_RUN | NOT_RUN       |       |

## Sign-off

Signing authority: `NOT_RUN_EXTERNAL_REQUIRED` Reviewer: `NOT_RUN` Date:
`NOT_RUN`

Do not mark PASS from a static SBOM, checksum, workflow definition, or local
source inspection. Verification requires the actual signed artifact and
trusted external authority evidence.
