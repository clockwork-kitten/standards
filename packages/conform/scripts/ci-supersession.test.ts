import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { inspectRuns } from "./ci-supersession.ts";

const pr = { event: "pull_request", number: 7 } as const;
const push = { event: "push", ref: "refs/heads/main" } as const;
const head = "c".repeat(40);
const latest = {
  event: pr.event,
  head_branch: "main",
  head_sha: head,
  id: 103,
  path: ".github/workflows/ci.yml",
  pull_requests: [{ number: pr.number }],
  repository: { full_name: "clockwork-kitten/standards" },
  run_attempt: 1,
  run_number: 3,
  status: "pending",
  workflow_id: 350_612_393,
};
const old = {
  ...latest,
  head_sha: "a".repeat(40),
  id: 101,
  run_number: 1,
  status: "in_progress",
};

describe("report-only CI supersession", () => {
  it("orders rapid PR and main updates independently of delivery", () => {
    const middle = {
      ...old,
      head_sha: "b".repeat(40),
      id: 102,
      run_number: 2,
      status: "queued",
    };
    for (const scope of [pr, push]) {
      const runs = [middle, latest, old].map((run) => ({
        ...run,
        event: scope.event,
      }));
      expect(inspectRuns(scope, head, runs)).toMatchObject({
        cancellation: "withheld",
        latest: 103,
        stale: [102, 101],
      });
    }
  });

  it("refuses delayed events, ties, uncertain PR identity and newest retries", () => {
    for (const extra of [
      { ...old, run_number: 4 },
      { ...old, run_number: 3 },
      { ...old, pull_requests: [], run_number: 4 },
      { ...latest, run_attempt: 2, run_number: 4 },
    ]) {
      expect(
        inspectRuns(pr, head, [old, latest, { ...extra, id: 104 }]),
      ).toMatchObject({
        cancellation: "withheld",
        reason: expect.stringContaining("unverified"),
        stale: [],
      });
    }
  });

  it.each(["pending", "in_progress"])(
    "isolates retries from newer %s work",
    (status) => {
      for (const run_attempt of [2, 3, 4]) {
        expect(
          inspectRuns(pr, head, [
            { ...latest, status },
            { ...old, run_attempt },
          ]),
        ).toMatchObject({
          cancellation: "withheld",
          latest: 103,
          stale: [],
        });
      }
    },
  );

  it("excludes other scopes, approvals, protected callers and same-SHA proofs", () => {
    const crux = {
      ...old,
      path: ".github/workflows/publish-crux.yml",
      workflow_id: 428_085_411,
    };
    for (const excluded of [
      { ...old, repository: { full_name: "another/standards" } },
      { ...old, workflow_id: crux.workflow_id },
      { ...old, path: ".github/workflows/release.yml" },
      { ...old, event: "workflow_dispatch" },
      { ...old, event: "push" },
      { ...old, pull_requests: [{ number: 8 }] },
      { ...old, status: "completed" },
      { ...old, status: "waiting" },
      { ...old, head_sha: head },
      crux,
      { ...crux, event: "workflow_dispatch", head_sha: head, run_number: 4 },
    ]) {
      expect(inspectRuns(pr, head, [latest, excluded])).toMatchObject({
        latest: 103,
        stale: [],
      });
    }
    expect(
      inspectRuns(push, head, [
        { ...latest, event: "push" },
        { ...old, event: "push", head_branch: "other/main" },
        old,
      ]),
    ).toMatchObject({ latest: 103, stale: [] });
  });

  it("keeps ordinary CI and its local callees read-only without shared slots", () => {
    for (const name of ["ci", "repo-hygiene", "markdown-conformance"]) {
      const file = new URL(
        `../../../.github/workflows/${name}.yml`,
        import.meta.url,
      );
      expect(readFileSync(file, "utf8")).not.toMatch(
        /^\s*concurrency\s*:|:\s*write\b|write-all|\/cancel\b/m,
      );
    }
  });
});
