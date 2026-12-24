import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const repository = "clockwork-kitten/standards";
const workflow = 350_612_393;
const sha = /^[a-f0-9]{40}$/;

type Run = {
  event: string;
  head_branch: string;
  head_sha: string;
  id: number;
  path: string;
  pull_requests: { number: number }[];
  repository: { full_name: string };
  run_attempt: number;
  run_number: number;
  status: string;
  workflow_id: number;
};

type Scope =
  | { event: "pull_request"; number: number }
  | { event: "push"; ref: "refs/heads/main" };

/** Compare direct CI first attempts only; a snapshot never authorizes cancellation. */
export function inspectRuns(scope: Scope, head: string, runs: Run[]) {
  const direct = runs.filter(
    (run) =>
      run.repository.full_name === repository &&
      run.workflow_id === workflow &&
      run.path === ".github/workflows/ci.yml" &&
      run.event === scope.event,
  );
  const matching = direct.filter((run) =>
    scope.event === "push"
      ? `refs/heads/${run.head_branch}` === scope.ref
      : run.pull_requests.length === 1 &&
        run.pull_requests[0]?.number === scope.number,
  );
  const [latest, ...older] = matching.toSorted(
    (a, b) => b.run_number - a.run_number,
  );
  const report = { cancellation: "withheld", head, scope };
  if (
    !latest ||
    !sha.test(head) ||
    latest.head_sha !== head ||
    latest.run_attempt !== 1 ||
    new Set(matching.map((run) => run.run_number)).size !== matching.length ||
    direct.some(
      (run) =>
        !Number.isSafeInteger(run.run_number) ||
        run.run_number < 1 ||
        (scope.event === "pull_request" &&
          run.run_number >= latest.run_number &&
          (run.pull_requests.length !== 1 ||
            !Number.isSafeInteger(run.pull_requests[0]?.number))),
    )
  ) {
    return {
      ...report,
      reason: "unverified head, order, association or attempt",
      stale: [],
    };
  }
  const stale = older
    .filter(
      (run) =>
        run.run_attempt === 1 &&
        ["in_progress", "pending", "queued"].includes(run.status) &&
        sha.test(run.head_sha) &&
        run.head_sha !== head,
    )
    .map((run) => run.id);
  return { ...report, latest: latest.id, reason: "read-only snapshot", stale };
}

function main(target: string | undefined): void {
  let scope: Scope;
  let head: string;
  if (target === "refs/heads/main") {
    scope = { event: "push", ref: target };
    head = JSON.parse(read("git/ref/heads/main")).object.sha;
  } else if (
    target &&
    /^[1-9]\d*$/.test(target) &&
    Number.isSafeInteger(Number(target))
  ) {
    scope = { event: "pull_request", number: Number(target) };
    const pr = JSON.parse(read(`pulls/${target}`));
    if (pr.state !== "open") throw new Error("Expected an open PR");
    head = pr.head.sha;
  } else {
    throw new Error("Expected an open PR number or refs/heads/main");
  }

  const pages: { total_count: number; workflow_runs: Run[] }[] = JSON.parse(
    read(
      `actions/workflows/${workflow}/runs?event=${scope.event}&per_page=100`,
      "--paginate",
      "--slurp",
    ),
  );
  const runs = pages.flatMap((page) => page.workflow_runs);
  if (
    pages.length === 0 ||
    pages.some((page) => page.total_count !== runs.length) ||
    new Set(runs.map((run) => run.id)).size !== runs.length
  ) {
    throw new Error("Incomplete run inventory; withholding supersession");
  }
  process.stdout.write(`${JSON.stringify(inspectRuns(scope, head, runs))}\n`);
}

function read(path: string, ...flags: string[]): string {
  return execFileSync("gh", ["api", `repos/${repository}/${path}`, ...flags], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv[2]);
}
