# Canon CI baseline

**Verified for sampled refs, 2026-12-23.** Direct CI and the release caller each request two macOS runners per full matrix. The push acquired only one on its first attempt. [Evidence method and scope](ci-baseline.md).

## Evidence and applicability

Read-only GitHub snapshot Dec 23; runs Dec 17. `gh api` relative to `repos/clockwork-kitten/canon`: paginated `rulesets?includes_parents=true` count 0, `rules/branches/main` [], `branches/main/protection` 404 "Branch not protected", `branches/main` protected=false, checks/contexts empty. Only main listed. No visible required contexts or compatibility aliases needed on this snapshot. Historical/deleted refs, hidden policy and future targets unknown; confirm with maintainer before extrapolating. PR base main, push main, dispatch main. No CI tag push or merge_group trigger.

`commits/{sha}/check-runs?filter=all&per_page=100` matched `actions/runs/{id}` by suite and attempt jobs by ID. Every check below: **github-actions (15368)**.

- [#10](https://github.com/clockwork-kitten/canon/pull/10) suite 135447061498: PR check head `b27c0f7c6d761220c26c872f8b5a0f1fa948bfb8`, not [tested merge](https://github.com/clockwork-kitten/canon/actions/runs/50114172464/job/154518809207) `5e41789b8aeb568dcfe457caa840f2ccc5bc32f6` (checkout log). PR and main CI blob `2a0620d66d377f18f131bd47933070b7e41f1c35`.
- Push suite 135453430973 and dispatch suite 135462481504: both on `aa9038e3308807368cda4ef2a45abfc8f493d6bd` (main push tip, dispatch ref commit, referenced CI SHA and resolved v0.2.0-alpha.1 tag). Distinct suites and prefixes, not interchangeable.

| Direct PR/push check | Reusable dispatch check |
|---|---|
| `packed-node (ubuntu-latest, 24)` | `verify-public / packed-node (ubuntu-latest, 24)` |
| `packed-node (ubuntu-latest, 26)` | `verify-public / packed-node (ubuntu-latest, 26)` |
| `packed-node (macos-latest, 24)` | `verify-public / packed-node (macos-latest, 24)` |
| `packed-node (macos-latest, 26)` | `verify-public / packed-node (macos-latest, 26)` |
| `conform` | `verify-public / conform` (skipped) |

Dispatch also reports `release` and `publish` directly. The matrix above is downstream of both, not a replacement for either.

## Producers and dependents

- [ci.yml](https://github.com/clockwork-kitten/canon/blob/aa9038e3308807368cda4ef2a45abfc8f493d6bd/.github/workflows/ci.yml) 352535095: unfiltered pull_request (default activities), push main, workflow_call with required string published-integrity. Contents read only. Independent packed-node legs (fail-fast false), Node 24/26, Bun latest, frozen install. Non-dispatch runs `bun run test:package` plus independent Ubuntu conform (typecheck, coverage tests, check, llms and conditional log build); no needs descendants. All applicable results contribute to workflow conclusion. Push success gates separate manual release, not an automatic dependent.
- [release.yml](https://github.com/clockwork-kitten/canon/blob/aa9038e3308807368cda4ef2a45abfc8f493d6bd/.github/workflows/release.yml) 352535495 workflow_dispatch: `release` (main only, Ubuntu, contents write/actions read) requires latest completed ci.yml **push** conclusion success on exact target before tag/GitHub Release -> `publish` (Ubuntu, clockwork-kitten owner, npm environment required reviewers and main-only branch policy per environments/npm and deployment-branch-policies; contents read/id-token write; tag checkout, npm provenance) -> `verify-public` calls local CI at caller revision, contents read, passes packed integrity. Dispatch event retained: `bun run test:package --public` with CANON_EXPECTED_INTEGRITY, no packed step; conform skipped. Nested matrix gates release conclusion, no further jobs or standalone verify-public check. Failure does not undo publication. No recovery authorization.
- [drain.yml](https://github.com/clockwork-kitten/canon/blob/aa9038e3308807368cda4ef2a45abfc8f493d6bd/.github/workflows/drain.yml) independent main intake/** push, contents write; not a caller or dependent. No other active workflows listed.

## Attempt evidence

`gh api repos/clockwork-kitten/canon/actions/runs/{id}/attempts/{n}/jobs`: fresh runner-backed executions only. Cells seconds **created to started / started to completed**; first is a wait proxy, not observed assignment (exact queue-to-assignment unknown throughout; includes scheduling and potentially approval). Second is job execution window, not test-only. Counts macOS/Linux. Retained checks have new IDs but same old runners and execution timestamps predating retry; do not count twice.

| Attempt / stage | New Mac/Linux | Mac 24 | Mac 26 | Linux 24 | Linux 26 | Other Ubuntu |
|---|---:|---|---|---|---|---|
| [PR 1](https://github.com/clockwork-kitten/canon/actions/runs/50114172464/attempts/1) packed + conform | 2/3 | 3/27 | 605/37 | 2/14 | 3/19 | conform 2/16 |
| [Push 1](https://github.com/clockwork-kitten/canon/actions/runs/50116515996/attempts/1) packed + conform | 1/3 | 604/22 | unacquired | 9/21 | 3/16 | conform 3/15 |
| [Push 2](https://github.com/clockwork-kitten/canon/actions/runs/50116515996/attempts/2) packed retry | 1/0 | retained | 4/35 | retained | retained | retained |
| [Dispatch 1](https://github.com/clockwork-kitten/canon/actions/runs/50119845020/attempts/1) release | 0/1 | - | - | - | - | 3/6 |
| Dispatch 1 publish | 0/1 | - | - | - | - | 1211/26 |
| Dispatch 1 public | 2/2 | 303/28 | 305/39 | 22/14 failed | 3/9 failed | conform skipped |
| [Dispatch 2](https://github.com/clockwork-kitten/canon/actions/runs/50119845020/attempts/2) public | 0/2 | retained | retained | 3/21 | 3/20 | conform skipped; release and publish retained, 0 new |

All other executed jobs succeeded. [Cancelled push check](https://github.com/clockwork-kitten/canon/actions/runs/50116515996/job/154527069435): `check-runs/154527069435/annotations` reports "The job was not acquired by Runner of type hosted even after multiple attempts" plus arm64 capacity advisory. No runner or steps; 902 s to cancellation, assignment and execution unknown, not zero. [Linux 24](https://github.com/clockwork-kitten/canon/actions/runs/50119845020/job/154553864674) and [26](https://github.com/clockwork-kitten/canon/actions/runs/50119845020/job/154553865204) actually executed after successful publication: `gh run view 50119845020 -R clockwork-kitten/canon --attempt 1 --log-failed` shows npm no matching version for `@clockwork-kitten/canon@0.2.0-alpha.1` (ETARGET), not runner shortage. Sample is not a latency forecast.
