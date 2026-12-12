# Reqzen in CI

The Reqzen action runs your flows and checks for API drift on every pull request. It uses the command line tool in this repository (`docs/CLI.md`), so nothing is installed from the internet and no code leaves your runner.

## What it does

1. **Scans** the service in `scan-path` and saves the current snapshot (`current.json`) in the report folder.
2. **Runs** the flow against the environment you name and records each step.
3. **Compares** the current snapshot with your `baseline` snapshot (drift).
4. **Reports**: a job summary, one pull request comment that is updated in place on every push, and the files below.

Files in `report-dir` (default `reqzen-report`): `current.json`, `run.json`, `run.junit.xml`, `drift.json`, `drift.junit.xml`. All text in them has secrets and token-like values removed. The same summary is shown in the job summary and the pull request comment.

## Set up

1. Make a baseline once, from a version you trust:
   `reqzen scan services/shop --service shop --out api/baseline.json`
   Commit it. Use the same `service` name in the action.
2. Put your flow and environment file in the repository (`api/smoke.flow.json`, `api/environments.json`).
3. Store the API token as a repository secret.
4. Copy `ci/action/example-workflow.yml` to `.github/workflows/reqzen.yml`, change `OWNER/reqzen` and the paths.

## Secrets

- Tokens come only from the **environment of the step**: `REQZEN_TOKEN`, or `REQZEN_TOKEN_<ENVIRONMENT>` (for `Staging` that is `REQZEN_TOKEN_STAGING`). There is deliberately **no input** for a token, so it can never appear in the workflow file, the action log or a cached input.
- Every secret found in the environment is announced to GitHub with `::add-mask::` before anything else runs, and every line the action prints, and the whole comment, passes through the same redaction as the CLI.
- The CLI is started without `GITHUB_TOKEN` and without the action inputs. `GITHUB_TOKEN` is used only to write the comment.
- Never use `pull_request_target` with this action on code from forks: it would run untrusted flows with your secrets.

## Inputs

| Input | Meaning | Default |
| --- | --- | --- |
| `flow` | Flow file to run (required) | |
| `flow-name` | Run one flow by name when the file has several | all |
| `environment` | Environment name (required) | |
| `env-file` | JSON file listing environments | |
| `catalog` | A snapshot to run from, instead of scanning | scan result |
| `scan-path` | Folder to scan | |
| `service` | Service name used for the scan and the baseline | folder name |
| `rules` | Custom scan rules file | |
| `baseline` | Snapshot to compare with; leave out to skip drift | |
| `fail-on` | `breaking`, `any` or `none` | `breaking` |
| `data` | CSV/JSON rows to run the flow once per row | |
| `allow-write` | Allow flows that change data | `false` |
| `allow-env` | Environments a write may run in (comma list) | none |
| `comment` | Write the pull request comment | `true` |
| `report-dir` | Folder for the report files | `reqzen-report` |

All paths must be inside the repository. Names may hold letters, digits, space and `_ . - /` and cannot start with `-`.

## Outputs

`exit-code`, `report-dir`, `commented`, `passed`, `failed`, `blocked`, `drift`, `drift-failed`, `junit-path`.

## Exit codes and what fails the job

| Code | Meaning |
| --- | --- |
| 0 | Everything passed; no drift that `fail-on` counts |
| 1 | A test step failed |
| 2 | Drift that `fail-on` counts |
| 3 | Configuration problem (nothing ran) |
| 4 | Blocked by policy (for example a write without `allow-write`, or production not allowed) |

If more than one applies, the most important wins: 3, then 4, then 1, then 2. A failed comment (for example no `pull-requests: write`) is a warning, not a failure.

## Safety defaults

- Flows are read-only unless `allow-write` is set **and** the environment is in `allow-env`.
- Production is blocked unless it is in `allow-env`, and the comment labels it "(production)".
- The summary escapes markup, tables and `@` mentions, so response text cannot change the comment. It is capped in rows and in size.
- The comment is found by a hidden marker and edited in place; pull requests from forks have a read-only token, so they get the job summary only.
