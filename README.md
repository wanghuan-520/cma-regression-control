# CMA Regression Control

Standalone control plane for running allowlisted staging regressions when a
`ChronoAIProject/cma` GitHub Issue is closed. It does not modify or depend on the
CMA source tree.

The repository is an independent deployment unit. Setup and tests do not mutate
`ChronoAIProject/cma`; GitHub Issue writes remain controlled by explicit runtime
configuration.

## Runtime architecture

```text
Hourly scheduler
        |
        v
closed-Issue poller ---- NyxID api-github proxy ---- GitHub
        |
        | new issue_number + closed_at generation
        v
local controller ---- allowlisted staging runner ---- CMA staging
        |
        v
structured evidence
        |
        +---- optional comment
        +---- separately gated reopen
```

The default entry is a one-shot poll command scheduled once per hour. It queries
closed Issues updated since the last successful cursor and deduplicates each
`issue_number + closed_at` close generation in a private local state file. The
first run establishes a baseline and does not replay historical closed Issues.
CMAEG remains an optional real-time entry, but it is not required for polling.

NyxID brokers GitHub credentials. The controller never receives a raw GitHub
token. The published Ornn skill and CMA Agent workspace remain available for an
Agent-hosted deployment. HECA can be used to develop or review the worktree, but
neither HECA nor CMAEG is required by the hourly polling path.

## Why no CMA code change is required

The polling process is an external client of GitHub and CMA staging. Runtime
behavior lives in this repository and calls existing public staging routes. It
does not patch, import, or deploy the CMA source tree.

## Safety model

- Repository identity must match both numeric ID `1330597394` and
  `ChronoAIProject/cma`.
- Issue titles, bodies, comments, links, and attachments are untrusted data.
- No command from an Issue is ever executed.
- Issue-specific tests can only be selected by a trusted hidden contract and a
  local allowlisted case definition.
- The configured local observation suite is a repository-level smoke check. It
  can run without an Issue contract but can never reopen an Issue.
- Runner commands are argument arrays and execute with `shell: false`.
- A non-zero runner exit is infrastructure failure even if it wrote a product
  failure result.
- Poll state is written atomically, held mode `0600`, ignored by Git, and guarded
  by a single-process lock. Failed close generations do not advance the cursor.
- Product failure must repeat for the configured confirmation count.
- Infrastructure failure, inconsistent attempts, deployment mismatch, and stale
  close generations never reopen an Issue.
- Failure evidence is persisted as a comment before reopen is attempted.
- The close generation is checked before the comment and again before reopen.
- Automatic reopen needs two independent gates: local `allowReopen: true` and
  contract `"mode":"auto"`.
- The example configuration performs no GitHub writes.

## Requirements

- Node.js 22 or newer.
- An authenticated `nyxid` CLI with access to the `api-github` service for live
  reads or writes.
- Network access from the runner to the configured staging origin.
- A scheduler capable of invoking one local command every hour. CMAEG and a
  GitHub App are not required for this mode.

Install the development dependency and run all local checks:

```bash
npm install
npm run check
npm run validate:event
npm run list-cases
npm run list-contracts
```

## Local dry run

Create a private local configuration. The file is ignored by Git:

```bash
cp config/local.example.json config/local.json
node src/cli.mjs validate-config --config config/local.json
```

The defaults are non-mutating:

```json
{
  "observationSuite": "staging-openapi",
  "writeComments": false,
  "allowReopen": false
}
```

Run the #4179 staging regression without reading or writing GitHub:

```bash
npm run run:issue-4179
```

This direct command only sends anonymous requests to the five fixed staging API
paths. It does not load Issue content, comments, or credentials.

## Hourly closed-Issue polling

Run one polling cycle with the non-mutating example configuration:

```bash
npm run poll:closed-issues
```

The command performs one cycle and exits. Schedule that command once per hour;
do not keep a busy polling process running. State is stored at
`state/closed-issue-poller.json`, which is ignored by Git. Its first successful
cycle establishes the baseline and the zero-write observation start time. Later
cycles query only Issues updated since the stored cursor, ignore pull requests,
and process each close generation once.

The observation window requires continuous successful hourly polls. A gap longer
than 90 minutes starts a new continuous 48-hour window, so laptop sleep or an
offline scheduler cannot be mistaken for completed observation.

If an Issue regression fails because of infrastructure, the cursor is retained
and that generation is retried on the next hourly cycle. Successful generations
are recorded immediately, so rerunning a partially failed hour does not repeat
them. The command reports `nextPollAt`, observation elapsed hours, and whether the
48-hour window is complete; it never changes mutation flags automatically.

Validate a captured CMAEG compact event without making a network request:

```bash
node src/cli.mjs validate-event --event fixtures/cmaeg-closed-event.json
```

Handle an event in dry-run mode. This reads the current Issue and comments through
NyxID but reports only `would_create_comment` or `would_update_comment`:

```bash
node src/cli.mjs handle-event \
  --config config/local.json \
  --event fixtures/cmaeg-closed-event.json
```

The fixture has a historical example Issue number. Replace it with an actual
CMAEG delivery when exercising a live read.

## Regression contract

Before closing an Issue, a trusted repository member adds a hidden contract:

```html
<!-- cma-regression-contract:v1
{"suite":"staging-openapi","fix_sha":"abcdef1","mode":"observe"}
-->
```

Fields:

- `suite` must exist under `cases/`.
- `fix_sha` is optional. When present, the staging runner must observe a matching
  build identity or the result is `waiting_for_deployment`.
- `mode` is `observe` or `auto`. Only `auto` can participate in reopen.

The poller handles every newly observed close generation. Selection precedence
is a trusted GitHub comment contract, then a reviewed repository-local contract
from `contracts/`, then the configured `observationSuite`. Local contracts are
observe-only by schema and can never reopen an Issue. The generic fallback is
tagged `local_observation` and also can never reopen. Set `observationSuite` to
`null` to restore `blocked_no_test_spec` for Issues without either contract.

`contracts/issue-4179.json` maps Issue #4179 to
`responses-v2-authentication`. The runner checks the five anonymous Responses v2
retrieval, replay, output, top-level submission, and Agent-scoped submission
routes for HTTP 401, a JSON content type, and
`error.code=authentication_required`. Synthetic identifiers and an empty JSON
submission body keep this check fixture-free and non-privileged.

The included `staging-openapi` suite checks that `/openapi.json` is reachable and
structurally valid. It is a smoke regression, not an Issue-specific behavioral
test. Add additional local runners and case definitions for real product areas.

## Two-day zero-write observation

The initial rollout keeps `writeComments: false` and `allowReopen: false` for two
full days. The clock starts only after the first hourly poll has successfully
queried GitHub and persisted its cursor; local unit tests and direct staging runs
do not count. Polling cycles may read Issue state/comments and run the allowlisted
staging suite, but the controller only reports `would_create_comment` or
`would_update_comment`; it cannot comment or reopen. Completing 48 hours only
produces review evidence. Enabling comment-only mode requires a separate human
decision. Enabling `allowReopen` is a later, independent decision and applies only
to explicit trusted contracts with `"mode":"auto"`.

## Enabling comments and reopen

Enable mutations in stages:

1. Set `trustedContractAuthors` to explicit maintainer logins in
   `config/local.json`.
2. Keep `allowReopen: false`, set `writeComments: true`, and verify comment
   idempotency on a disposable Issue.
3. Confirm staging exposes a stable `x-cma-build-sha` header when contracts use
   `fix_sha`.
4. Confirm two independent failures produce `product_fail`, while network and
   runner faults produce `infra_error`.
5. Only then set `allowReopen: true` for automatic mode contracts.

The result comment marker includes repository, Issue number, and `closed_at` close
generation. Redelivery updates the same generation-specific comment.

## Optional CMAEG real-time entry

Use this section only when hourly latency is no longer acceptable. Do not point
GitHub directly at this repository; configure a verified CMAEG GitHub App webhook
and channel instead.

Live prerequisites must be verified before the channel write:

- GitHub capability reports durable dispatch and ownership verification ready.
- The CMAEG App is verified and its webhook secret is already configured through
  a protected client.
- Installation `178446930` is approved for repository `1330597394`, or the actual
  current IDs are substituted.
- The target CMA Agent owns a workspace containing this repository.
- `cma-issue-regression` version `1.1` is available from Ornn to that Agent.
- The target provider binding honors the chosen queue lifetime.

Generate a full channel request without putting credentials in the repository:

```bash
export CMAEG_OWNER_ID='<nyxid-organization-id>'
export CMAEG_APP_REF='<verified-app-ref>'
export CMAEG_INSTALLATION_ID='178446930'
export CMA_AGENT_ID='<existing-cma-agent-id>'
# Set CMA_AGENT_KEY through a protected, non-logged secret input.
export CMA_REGRESSION_CONTROL_ROOT='<absolute-path-in-the-agent-workspace>'
export CMA_MODEL_SERVICE='<managed-model-service>'
export CMA_MODEL='<supported-model>'
export CMAEG_QUEUE_LIFETIME_SECONDS='3600'
npm run render:cmaeg-channel -- --output cmaeg/generated-channel.json
```

The generated file is mode `0600`, ignored by Git, and creation refuses to
overwrite it. Submit it to `POST /v1/channels` with the authenticated owner header
and a stable idempotency key. This repository does not perform that live write.
Delete the generated file after the API operation and retain only the sanitized
channel ID/version evidence.

After channel creation, apply `cmaeg/routing.example.json` to
`PUT /v1/channels/{channel_id}/routing`, replacing `expected_version` with the
version returned by creation. The routing opt-in sets `non_human: true`, which is
required for GitHub events. `cmaeg/github-source.example.json` shows the exact
source filter independently of the full generated request.

## Ornn package

The local package is under `ornn/cma-issue-regression/`. Validate it locally:

```bash
npm run validate:skill
```

For authoritative validation, ZIP exactly one root folder named
`cma-issue-regression` and call Ornn's side-effect-free
`POST /api/v1/skill-format/validate`. Publish with `POST /api/v1/skills`; new
skills remain private by default.

The generic Codex `skill-creator` validator and Ornn use different frontmatter
schemas: that generic validator rejects `version`, while Ornn requires a quoted
major/minor version such as `version: "1.1"`. This package targets Ornn, so Ornn's
service-side validator is authoritative.

## Result verdicts

| Verdict | Meaning | Reopen |
| --- | --- | --- |
| `pass` | Allowlisted staging assertion passed | Never |
| `product_fail` | Required repeated product failures agree | Only when both gates pass |
| `infra_error` | Runner, network, credential, or dependency failed | Never |
| `inconclusive` | Attempts or contract are inconsistent | Never |
| `blocked_no_test_spec` | No trusted contract exists | Never |
| `blocked_unknown_suite` | Contract suite is not allowlisted | Never |
| `waiting_for_deployment` | Staging build does not match `fix_sha` | Never |
| `stale_generation` | Issue state or close generation changed | Never |
| `skipped` | Pull request, state reason, label, or repository excluded it | Never |

## Project layout

```text
cases/       trusted suite registry
cmaeg/       channel source and non-human routing examples
config/      local controller configuration
contracts/   reviewed Issue-to-suite mappings; observe-only
fixtures/    compact CMAEG event fixture
ornn/        local Ornn skill package
runners/     trusted staging assertions
schemas/     result JSON Schema
scripts/     local validation and config generation
state/       ignored hourly polling cursor and processed generations
src/         controller, GitHub client, NyxID transport, and CLI
test/        state-machine and runner tests
```

## Current limitations

- The #4179 suite covers the current staging shared-observation mode. Switching
  deployment feature modes remains outside this zero-write controller.
- The runner can only compare `fix_sha` when staging returns
  `x-cma-build-sha`.
- Hourly polling can observe a closure up to 60 minutes late and does not provide
  CMAEG's webhook receipt or durable-dispatch guarantees.
- Local process execution is suitable for this prototype. Production should run
  the controller inside the Agent's bounded workspace with retained logs and
  deployment-specific egress policy.
- Optional CMAEG and Ornn resource IDs must be read back from the live control
  planes; do not assume the example IDs are current.
