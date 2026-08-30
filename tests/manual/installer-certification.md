# Installer and clean-machine certification sheet

External/manual template only. Perform on an isolated Windows 10/11 clean
machine or VM with a documented snapshot. A build artifact or installer
metadata report is not a clean-machine result.

## Candidate and machine

| Field                          | Actual                                     |
| ------------------------------ | ------------------------------------------ |
| Tester/date                    | NOT_RUN                                    |
| Candidate version/tag/commit   | NOT_RUN                                    |
| Installer filename and SHA-256 | NOT_RUN                                    |
| Windows version/build          | NOT_RUN                                    |
| VM/provider or machine ID      | NOT_RUN                                    |
| Clean snapshot ID              | NOT_RUN                                    |
| Architecture                   | NOT_RUN                                    |
| Network policy                 | NOT_RUN                                    |
| Evidence root                  | `artifacts/s14/manual/installer/<run-id>/` |

## Procedure and results

| Trace ID | Scenario               | Expected observation                            | Actual observation | Result  | Evidence path | Notes |
| -------- | ---------------------- | ----------------------------------------------- | ------------------ | ------- | ------------- | ----- |
| TR-025   | Clean install          | Installer succeeds on a clean machine           | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-727   | Installer package      | Expected package is present                     | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-728   | Required files         | All required files are installed                | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-729   | Desktop/start menu     | Shortcuts are correct                           | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-730   | First launch           | App launches without stale state                | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-731   | Upgrade                | Upgrade preserves supported state               | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-732   | Rollback               | Rollback procedure is usable                    | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-733   | Uninstall              | Uninstall removes expected files                | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-734   | Reinstall              | Reinstall returns to a usable state             | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-735   | Offline launch         | Candidate launches with network disabled        | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-736   | Logs                   | Logs are written to documented location         | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-737   | Diagnostics            | Copy diagnostics contains expected data         | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-738   | Version/About          | Installed version is visible                    | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-739   | File permissions       | Install does not require undocumented elevation | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-740   | Update manifest        | Update metadata points to the candidate         | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-741   | Auto updater           | Update completes and can restart                | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-742   | Update failure         | Failure leaves a recoverable install            | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-743   | Uninstall after update | Updated install uninstalls cleanly              | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-744   | Artifact retention     | Installer evidence is archived                  | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-745   | Release smoke          | Release smoke procedure is complete             | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-746   | Installer smoke        | Installer smoke test passes                     | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-747   | Release notes          | Notes match installed candidate                 | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-748   | Provenance             | Provenance identifies source candidate          | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-749   | Checksums              | Checksums match retained files                  | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-750   | SBOM                   | SBOM is retained and reviewable                 | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-752   | Auto updater           | Updater behavior is observed                    | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-754   | Rollback/reinstall     | Procedure is observed end to end                | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-755   | Changelog              | Changelog is included and accurate              | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-756   | Logs                   | Release logs are available                      | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-757   | Copy diagnostics       | Diagnostic export is usable                     | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-758   | Content version        | Content version is visible in About             | NOT_RUN            | NOT_RUN | NOT_RUN       |       |
| TR-801   | Installer smoke test   | Installer smoke test passes                     | NOT_RUN            | NOT_RUN | NOT_RUN       |       |

## Sign-off

Final result: `BLOCKED` until every applicable row has actual observation,
evidence, tester/date, and independent review. No clean-machine or installer
result is claimed by this template.
