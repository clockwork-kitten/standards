# Standards / Crux: execution and check baseline

**Verified for sampled refs, 2026-12-23.** All three required checks matched the configured app on both PR and push. Standards and Crux use Linux only. [Evidence method and scope](ci-baseline.md).

## Protection and attribution

`gh api repos/clockwork-kitten/standards/` with [rules/branches/main](https://api.github.com/repos/clockwork-kitten/standards/rules/branches/main) and [rulesets?includes_parents=true](https://api.github.com/repos/clockwork-kitten/standards/rulesets?includes_parents=true) each returned `[]`. [Classic protection](https://api.github.com/repos/clockwork-kitten/standards/branches/main/protection) requires strict up-to-date checks, all app **15368**, exactly `conform`, `hygiene / required-files`, `reusable-markdown / markdownlint`. Admin enforcement, linear history, resolved conversations and PR review configuration (0 approvals); no force pushes/deletions. Paginated branches: main alone marked protected of 17. Current snapshot, not historical protection or evidence about deleted/future refs. Confirm unsampled refs with maintainers before extending scope.

`gh api repos/clockwork-kitten/standards/commits/{sha}/check-runs?filter=all&per_page=100` verified every listed check, including skips, as `github-actions` 15368. Each required name occurred exactly once per sampled head.

- [PR 38](https://github.com/clockwork-kitten/standards/pull/38) into main changed `packages/crux/**`. [9 checks](https://api.github.com/repos/clockwork-kitten/standards/commits/469b490ef756127e2365d805b4e3fde2aaf38cf8/check-runs?filter=all) on PR head `469b490ef756127e2365d805b4e3fde2aaf38cf8`, not the test merge. [CI run metadata](https://api.github.com/repos/clockwork-kitten/standards/actions/runs/48465169391) resolves both local calls at `refs/pull/38/merge`, `37e999f24bef03ad47f428bbec493b12c3f87907` (0 check runs there).
- Main push and later main dispatch: [13 checks](https://api.github.com/repos/clockwork-kitten/standards/commits/1f9d716737112d58b76a4ddf9fc9d13aef8dd1ba/check-runs?filter=all) on `1f9d716737112d58b76a4ddf9fc9d13aef8dd1ba`, also the push reusable SHA. Four Crux names repeat across events; match run, caller, event and attempt, not SHA/name alone.

## Producers and dependents

All jobs `ubuntu-latest`. Workflow permissions `contents: read` except as noted; repository default read, Actions PR review approval disabled.

- [ci.yml](https://github.com/clockwork-kitten/standards/blob/1f9d716737112d58b76a4ddf9fc9d13aef8dd1ba/.github/workflows/ci.yml) ID 350612393: unfiltered pull_request and main branch push. Parallel direct `canonical-vectors` matrix and `conform`, plus `hygiene` -> `repo-hygiene.yml` -> `required-files`, `reusable-markdown` -> `markdown-conformance.yml` -> `markdownlint` (local workflow_call, no extra caller runner). Both conform and markdown use Canon v0.1. No needs descendants. Separate [release.yml](https://github.com/clockwork-kitten/standards/blob/1f9d716737112d58b76a4ddf9fc9d13aef8dd1ba/.github/workflows/release.yml) dispatch reads latest completed CI conclusion at target SHA unless explicitly bypassed; actions read, contents write. Not triggered by CI.
- [publish-crux.yml](https://github.com/clockwork-kitten/standards/blob/1f9d716737112d58b76a4ddf9fc9d13aef8dd1ba/.github/workflows/publish-crux.yml) ID 428085411: PR or main branch push only for `.github/workflows/publish-crux.yml`, `bun.lock`, `package.json`, `packages/crux/**`; dispatch with version independent of paths. Both `distribution` legs (packed + captured provenance) -> `release-check` -> `publish`. Both descendants require main dispatch; other dispatch refs run distribution only by definition, not observed. No Crux check required by classic protection. No automatic rerun of publish or predecessors capable of reaching it.
- [crux-npm](https://api.github.com/repos/clockwork-kitten/standards/environments/crux-npm) protected branches and required reviewers; [approval observed](https://api.github.com/repos/clockwork-kitten/standards/actions/runs/50094490898/approvals). Publish alone adds `id-token: write`, group `crux-npm-publish`, cancellation false. Node 24 rechecks availability, repacks, publishes npm with provenance (9s), verifies public artifact/attestation (161s) **inside the same job**. [Existing verifier](https://github.com/clockwork-kitten/standards/blob/1f9d716737112d58b76a4ddf9fc9d13aef8dd1ba/packages/crux/test/distribution/verify-published-package.mjs#L299-L319) catches the whole verification loop, up to 31 tries with 6s sleeps, not a shared elapsed deadline.

## Evidence by attempt

`gh api repos/clockwork-kitten/standards/actions/runs/{run}/attempts/{attempt}/jobs`: cells are job ID and **created-to-start / start-to-completion seconds**. True queue-to-assignment unknown: no assignment timestamp. First interval is a proxy, includes approval/other waits, not runner scarcity. One named hosted runner per numeric cell, all successful. Skips have no assignment; durations N/A.

| Exact context | [PR CI](https://github.com/clockwork-kitten/standards/actions/runs/48465169391/attempts/1) / [Crux](https://github.com/clockwork-kitten/standards/actions/runs/48465169507/attempts/1) | [Push CI](https://github.com/clockwork-kitten/standards/actions/runs/50094320317/attempts/1) / [Crux](https://github.com/clockwork-kitten/standards/actions/runs/50094320178/attempts/1) | [Dispatch Crux](https://github.com/clockwork-kitten/standards/actions/runs/50094490898/attempts/1) |
|---|---|---|---|
| canonical-vectors / node-24 | 148875213247 3/7 | 154448669675 3/6 | N/A |
| canonical-vectors / node-26 | 148875213762 4/6 | 154448670301 3/7 | N/A |
| conform | 148875216188 3/31 | 154448670369 3/25 | N/A |
| hygiene / required-files | 148875221233 3/4 | 154448670371 3/6 | N/A |
| reusable-markdown / markdownlint | 148875213867 3/12 | 154448670872 3/8 | N/A |
| distribution / node-24 | 148875218187 3/11 | 154448669316 3/17 | 154449289193 7/10 |
| distribution / node-26 | 148875212541 3/12 | 154448669933 3/12 | 154449289860 3/8 |
| release-check | skipped | skipped | 154449510318 6/3 |
| publish | skipped | skipped | 154449629441 3087/181 |

Attempt 1 each: PR and push each 5 CI + 2 distribution; dispatch 2 distribution + 1 validation + 1 combined publish/proof. Zero macOS. Historical PR run `47242300516` at `3c0cb4ea21c2698750b0942f873969dcb6e97521`: [attempt 1](https://github.com/clockwork-kitten/standards/actions/runs/47242300516/attempts/1) Node 24 2/131, 26 2/556; [attempt 2](https://github.com/clockwork-kitten/standards/actions/runs/47242300516/attempts/2) 24 3/10, 26 3/29. Two Linux acquisitions each; older graph included skipped bootstrap, not evidence of current rerun eligibility. No changes or reruns performed.
