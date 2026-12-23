# CI check producers and runner demand

This 2026-12-23 GitHub snapshot compares required checks with actual CI and release jobs. Each linked inventory can be reviewed independently. Conform awaits a separate post-merge inventory.

| Inventory | Verified scope | Job/check matches | Fresh macOS acquisitions on first attempt: PR / push / dispatch |
|---|---|---:|---|
| [Canon](ci-baseline-canon.md) | Direct CI and nested public verification | 29 | 2 / 1 / 2 |
| [Crucible](ci-baseline-crucible.md) | CI, verify, publish and public proof | 43 | 2 / 0 / 4 |
| [Standards and Crux](ci-baseline-standards.md) | CI, local reusable checks, distribution and protected publication | 32 | 0 / 0 / 0 |

Counts include all sampled attempts in the matches column, including skips, retained results and the older Crux example. Acquisition columns use only the primary examples. All 104 job records matched GitHub Actions app `15368`. Only Standards exposed required main contexts. No observed required name is a macOS matrix leg. This is not authorization to change checks, rerun jobs or alter protection.

## Reproduce the evidence

Set `repo` to `canon`, `crucible` or `standards`. Use the branch, full check SHA, run, attempt, environment and job IDs from each inventory or its linked run. These are independent read-only commands; credentials, reviewer identities and local paths are omitted. Read all pages, including older attempts, before comparing totals.

```sh
r="repos/clockwork-kitten/$repo"
gh api --paginate "$r/branches"
gh api --paginate "$r/rulesets?includes_parents=true"
gh api "$r/rules/branches/$branch"
gh api "$r/branches/$branch/protection"
gh api "$r/actions/workflows"
gh api "$r/actions/runs/$run" --jq '{workflow_id,path,event,head_branch,head_sha,check_suite_id,run_attempt,referenced_workflows}'
gh api --paginate "$r/commits/$sha/check-runs?filter=all&per_page=100" \
  --jq '.check_runs[] | [.id,.check_suite.id,.head_sha,.app.id,.name,.conclusion]'
gh api --paginate "$r/actions/runs/$run/attempts/$attempt/jobs?per_page=100" \
  --jq '.jobs[] | [.id,.name,.conclusion,.runner_id,.created_at,.started_at,.completed_at,(.steps|length)]'
gh api "$r/check-runs/$job/annotations" --jq '.[].message'
gh api "$r/actions/jobs/$job/logs" | grep -E 'ETARGET|No matching version found'
gh api "$r/environments/$environment" --jq '{rules:[.protection_rules[].type],deployment_branch_policy}'
gh api "$r/actions/runs/$run/approvals" --jq '.[].state'
```

Match job ID to check ID, suite to run, and compare SHA, name, source app and conclusion. A PR check head is not necessarily the checkout commit. Distinguish callers and events even on the same SHA. Compare the pinned workflow graph with actual results, including conditional skips.

**Timing:** Count fresh assigned jobs, not matrix slots or copied check IDs. Retained results repeat an earlier runner and execution window. Exact queue-to-assignment is **unknown** in every table: GitHub exposes job creation, start and completion here, not a separate assignment timestamp. The first interval includes scheduling and possibly approval; the second measures job execution, not just tests. A cancelled job with explicit non-acquisition evidence has neither a measured queue-to-assignment nor execution duration.

**Escalation:** The three sampled main branches have corroborated protection reads. Other bases, deleted refs, hidden rules and historical settings remain unverified. Repository maintainers must confirm effective policy before relying on those scopes; a missing response alone does not establish absence. Recheck current rules and producers before changing them. Historical cancellation intent, approval delays and platform rerun behavior cannot be inferred from these samples.
