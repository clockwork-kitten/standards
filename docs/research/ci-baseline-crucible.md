# Crucible CI baseline

**Verified for sampled refs, 2026-12-23.** CI, pre-publication verification and public proof each request two macOS runners per full matrix. Four jobs never acquired a runner; three different jobs ran and failed resolving the published version. [Evidence method and scope](ci-baseline.md).

## Protection and check contract

`gh api` GET under `repos/clockwork-kitten/crucible/`: `rulesets?includes_parents=true` returned zero; `rules/branches/{branch}` returned `[]` and `branches/{branch}/protection` returned 404 **Branch not protected** for both `main` and `josephcarey-crucible-prerelease`. All six listed branches had `protected:false`. No visible required checks or app constraints on sampled refs. This is current state, not historical proof or a guarantee for other/future PR bases; confirm with maintainers before relying on unseen policy.

`commits/{sha}/check-runs?filter=all&per_page=100` matched job IDs and names from `actions/runs/{run}/attempts/{n}/jobs`: all 43 rows (including retained results) from **GitHub Actions / `github-actions` 15368**. Exact check names below; workflow titles are not context prefixes. `actions/workflows` listed only these two active workflows; `referenced_workflows` empty, no reusable callers, nested names or cross-workflow `needs`.

| Workflow / job | Exact check-run names |
|---|---|
| CI / ci | `ci (ubuntu-latest, 24)`, `ci (ubuntu-latest, 26)`, `ci (macos-latest, 24)`, `ci (macos-latest, 26)` |
| Publish / verify | `verify (ubuntu-latest, 24)`, `verify (ubuntu-latest, 26)`, `verify (macos-latest, 24)`, `verify (macos-latest, 26)` |
| Publish / publish | `publish` |
| Publish / public-proof | `public-proof (ubuntu-latest, 24)`, `public-proof (ubuntu-latest, 26)`, `public-proof (macos-latest, 24)`, `public-proof (macos-latest, 26)` |

- [CI 441389018](https://github.com/clockwork-kitten/crucible/blob/254e57abcd7c92aa637debc030a89132ee7dffa3/.github/workflows/ci.yml#L1-L27): direct `pull_request` (default opened/synchronize/reopened, no base/path filters) or push to `refs/heads/main` only. No concurrency group or dependents. [PR #5](https://github.com/clockwork-kitten/crucible/pull/5) into main, [run](https://github.com/clockwork-kitten/crucible/actions/runs/50380009031): checks on PR head `7e69927112cb645995d186ea2d9207e5c70688b1`, **not** [checkout](https://github.com/clockwork-kitten/crucible/actions/runs/50380009031/job/155429797050) `93e8228b2bc12f350a123721920bef954ecfd9b4`. PR association via `commits/{sha}/pulls` (run PR array empty). Same CI blob at PR head and main. [Push](https://github.com/clockwork-kitten/crucible/actions/runs/51380819983) and [dispatch](https://github.com/clockwork-kitten/crucible/actions/runs/51389350743) checks both on `254e57abcd7c92aa637debc030a89132ee7dffa3`, respectively pushed tip and selected main revision.
- [Publish 458339016](https://github.com/clockwork-kitten/crucible/blob/254e57abcd7c92aa637debc030a89132ee7dffa3/.github/workflows/publish.yml#L1-L87): `workflow_dispatch` only, required version, concurrency `crucible-publish`. `verify` and `publish` require main; other refs skip these and transitively proof. All verify legs require matching package version `X.Y.Z-alpha.N` and CI success; Ubuntu 24 alone creates/uploads candidate. All four gate `publish` (Ubuntu Node 24, `npm-publish` environment, candidate SHA-512, `npm publish --ignore-scripts --provenance --access public --tag next`), then all four terminal `public-proof` consumers run `bun run test:public` with publish integrity. Never automatically rerun verify (reaches release) or dispatch jobs. `environments/npm-publish` currently requires review (one configured reviewer) and deployment branch policy `main`; `actions/runs/51389350743/approvals` returned `[]`, so historical approval details unknown.
- All matrices fail-fast false, checkout v4, setup-node v4, Bun 1.3.14, frozen install; CI and verify run `bun run ci`. Declared token `contents: read` only except publisher adds `id-token: write`. No explicit job timeouts. No evidence of non-main dispatch execution in this sample.

## Execution evidence

`gh api repos/clockwork-kitten/crucible/actions/runs/{run}/attempts/{n}/jobs` (Dec 18 PR, Dec 23 push/dispatch UTC). **M/U** = fresh macOS/Ubuntu acquisitions. Cells = seconds **created→started / started→completed** for assigned jobs, success unless F. First interval is a queue proxy, not precise assignment; true assignment timestamps unknown. Publisher's 63s includes any environment wait, not separable. R = retained prior result (same runner and original execution predates new job creation), not a fresh acquisition. C = cancelled unacquired, both timings unknown; parentheses give created→cancelled only. Dash = no such leg.

| Attempt / stage | M/U | mac24 | mac26 | Ubuntu24 | Ubuntu26 |
|---|---:|---|---|---|---|
| [PR 1](https://github.com/clockwork-kitten/crucible/actions/runs/50380009031/attempts/1) ci | 2/2 | 606/78 | 304/85 | 7/58 | 7/49 |
| [Push 1](https://github.com/clockwork-kitten/crucible/actions/runs/51380819983/attempts/1) ci | 0/2 | C (902) | C (902) | 7/48 | 8/60 |
| [Push 2](https://github.com/clockwork-kitten/crucible/actions/runs/51380819983/attempts/2) ci | 1/0 | C (901) | 304/92 | R | R |
| [Push 3](https://github.com/clockwork-kitten/crucible/actions/runs/51380819983/attempts/3) ci | 1/0 | 304/82 | R | R | R |
| [Dispatch 1](https://github.com/clockwork-kitten/crucible/actions/runs/51389350743/attempts/1) verify | 2/2 | 5/82 | 4/64 | 8/75 | 8/69 |
| 1 publish | 0/1 | - | - | 63/8 | - |
| 1 public-proof | 2/2 | 89/10 F | 305/69 | 7/10 F | 8/13 F |
| [Dispatch 2](https://github.com/clockwork-kitten/crucible/actions/runs/51389350743/attempts/2) verify | 0/0 | R | R | R | R |
| 2 publish | 0/0 | - | - | R | - |
| 2 public-proof | 0/2 | C (903) | R | 8/42 | 8/45 |
| [Dispatch 3](https://github.com/clockwork-kitten/crucible/actions/runs/51389350743/attempts/3) verify | 0/0 | R | R | R | R |
| 3 publish | 0/0 | - | - | R | - |
| 3 public-proof | 1/0 | 605/52 | R | R | R |

`check-runs/{job}/annotations` for [push 24](https://github.com/clockwork-kitten/crucible/actions/runs/51380819983/job/158749802095), [push 26](https://github.com/clockwork-kitten/crucible/actions/runs/51380819983/job/158749803130), [retry 24](https://github.com/clockwork-kitten/crucible/actions/runs/51380819983/job/158762189362) and [proof retry 24](https://github.com/clockwork-kitten/crucible/actions/runs/51389350743/job/158786227164): “The job was not acquired by Runner of type hosted even after multiple attempts” plus macOS arm64 capacity advisory, no runner name or steps. Synthetic start equals creation; not zero queue or ~15 minutes execution. Cancellation intent and rerun mechanism not established.

After [one successful publish](https://github.com/clockwork-kitten/crucible/actions/runs/51389350743/job/158780651628), `actions/jobs/{job}/logs` confirms `ETARGET` for `@clockwork-kitten/crucible@0.1.0-alpha.1` in [Ubuntu 24](https://github.com/clockwork-kitten/crucible/actions/runs/51389350743/job/158781540551), [Ubuntu 26](https://github.com/clockwork-kitten/crucible/actions/runs/51389350743/job/158781540399), [macOS 24](https://github.com/clockwork-kitten/crucible/actions/runs/51389350743/job/158781540495) proof (macOS log: `npm pack`). Exact propagation interval unknown. Both push and dispatch finished green on attempt 3 without re-executing publication.
