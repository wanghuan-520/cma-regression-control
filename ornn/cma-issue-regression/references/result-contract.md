# Result Contract

The controller returns `schema: cma-regression-result/v1`.

| Verdict | Meaning | Issue state action |
| --- | --- | --- |
| `pass` | The allowlisted assertion passed against one stable staging build. | Keep closed. |
| `product_fail` | The same allowlisted product assertion failed for the required confirmations. | Reopen only when every mutation gate passes. |
| `infra_error` | The runner, fixture, credential, browser, network, or staging dependency failed. | Never reopen. |
| `inconclusive` | Attempts disagreed or the contract could not produce a stable conclusion. | Never reopen. |
| `blocked_no_test_spec` | No trusted regression contract was found. | Never reopen. |
| `blocked_unknown_suite` | The requested suite is not in the local allowlist. | Never reopen. |
| `waiting_for_deployment` | The observed staging identity does not match the contract fix SHA. | Retry later; never reopen. |
| `stale_generation` | Issue state or `closed_at` changed while the run was active. | Discard the result. |
| `skipped` | Repository, issue kind, state reason, or skip policy excluded the issue. | No mutation. |

GitHub comments use a generation-specific hidden marker. Repeated delivery updates the same marker instead of creating a second conclusion. Reopen is ordered after the failure comment and is confirmed by the GitHub response.

`testSelection.source` distinguishes `trusted_contract`, `local_contract`, and `local_observation`.
Both local sources are permanently ineligible for reopen. A repository-local contract can map one
Issue to a reviewed suite during zero-write rollout, but only a trusted GitHub comment contract can
later authorize automatic mode.
