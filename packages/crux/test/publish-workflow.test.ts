import { describe, expect, test } from "bun:test";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const WORKFLOW_PATH = fileURLToPath(
  new URL("../../../.github/workflows/publish-crux.yml", import.meta.url),
);
const VERIFIER_PATH = fileURLToPath(
  new URL("distribution/verify-published-package.mjs", import.meta.url),
);
const VERSION_COMMAND = 'npm pkg set "version=$VERSION" --workspaces=false';
const PACKAGE_PATH = fileURLToPath(new URL("../package.json", import.meta.url));

async function copyFixtureFile(
  fixtureRoot: string,
  repositoryPath: string,
): Promise<void> {
  const destination = join(fixtureRoot, repositoryPath);
  await mkdir(dirname(destination), { recursive: true });
  await cp(join(REPOSITORY_ROOT, repositoryPath), destination);
}

async function listFixtureFiles(
  root: string,
  directory = root,
): Promise<string[]> {
  const files: string[] = [];
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFixtureFiles(root, path)));
    } else {
      files.push(relative(root, path));
    }
  }
  return files.toSorted();
}

describe("Crux publication workflow", () => {
  test("keeps publication manual, protected, and OIDC-only", async () => {
    const workflow = await readFile(WORKFLOW_PATH, "utf8");

    expect(workflow).toContain(
      "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'",
    );
    expect(workflow).toContain(
      String.raw`^0\.[0-9]+\.[0-9]+-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*$`,
    );
    expect(workflow).toContain(
      "@clockwork-kitten/crux@$VERSION already exists and cannot be replaced",
    );
    expect(workflow).toContain("Recheck immutable version after approval");
    expect(workflow).toContain(
      "version is no longer unpublished (registry HTTP $status)",
    );
    expect(workflow).toContain("environment: crux-npm");
    expect(workflow.match(/environment: crux-npm/g)).toHaveLength(1);
    expect(workflow).toContain("group: crux-npm-publish");
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow).toContain("id-token: write");
    expect(workflow.match(/id-token: write/g)).toHaveLength(1);
    expect(workflow).toContain(
      "npx --yes npm@12.2.3 publish --access public --provenance --tag next",
    );
    expect(workflow.match(/\bnpm@\S+ publish\b/g)).toHaveLength(1);
    expect(workflow).toContain("registry=https://registry.npmjs.org");
    expect(workflow).toContain(
      '--registry="$registry" --dry-run=false --json > "$RUNNER_TEMP/crux-publication.json"',
    );
    expect(workflow).toContain(
      "PUBLISHED_REGISTRY: ${{ steps.publication.outputs.registry }}",
    );
    expect(workflow).toContain(
      'verify-published-package.mjs "$VERSION" "$RUNNER_TEMP/crux-publication.json"',
    );
    expect(workflow).not.toContain("bootstrap");
    expect(workflow).not.toContain("NPM_BOOTSTRAP_TOKEN");
    expect(workflow).not.toContain("NODE_AUTH_TOKEN");
    expect(workflow).not.toContain("secrets.");
    expect(workflow).not.toContain("--tag latest");
  });

  test("requires exact registry metadata and signed provenance evidence", async () => {
    const workflow = await readFile(WORKFLOW_PATH, "utf8");
    const verifier = await readFile(VERIFIER_PATH, "utf8");

    expect(
      workflow.match(/verify-published-package\.mjs "\$VERSION"/g),
    ).toHaveLength(1);
    expect(
      workflow.match(/npm ci --ignore-scripts --no-audit --no-fund/g),
    ).toHaveLength(2);
    expect(workflow).toContain("Verify captured npm provenance");
    expect(verifier).toContain("new Verifier(");
    expect(verifier).toContain("bundleFromJSON(provenance.bundle)");
    expect(verifier).toContain("subjectAlternativeName");
    expect(verifier).toContain("extensions: { issuer:");
    expect(verifier).toContain(
      "githubActionsIdentityFromEnvironment(process.env)",
    );
    expect(verifier).toContain('"1.3.6.1.4.1.57264.1.19": context.commitSha');
    expect(verifier).toContain('"1.3.6.1.4.1.57264.1.21": runInvocation');
    expect(verifier).toContain(
      '"1.3.6.1.4.1.57264.1.23": DEPLOYMENT_ENVIRONMENT',
    );
    expect(verifier).toContain(
      '"1.3.6.1.4.1.57264.1.24": githubEnvironmentSubject(',
    );
    expect(verifier).toContain("CRUX_REPOSITORY,");
    expect(verifier).toContain("DEPLOYMENT_ENVIRONMENT,");
    expect(verifier).toContain("ctlogThreshold: 1");
    expect(verifier).toContain("tlogThreshold: 1");
    expect(verifier).toContain("REGISTRY_PROPAGATION_TIMEOUT_MS = 180_000");
    expect(verifier).toContain(
      "Math.floor(REGISTRY_PROPAGATION_TIMEOUT_MS / RETRY_DELAY_MS) + 1",
    );
    expect(verifier).toContain(
      "published tarball does not match dist.integrity",
    );
    expect(verifier).toContain("dist.attestations.provenance.predicateType");
    expect(verifier).toContain("https://slsa.dev/provenance/v1");
    expect(verifier).toContain("verificationMaterial?.tlogEntries");
    expect(verifier).toContain("https://in-toto.io/Statement/v1");
    expect(verifier).toContain(
      "npm provenance subject does not match the published tarball",
    );
  });

  test("sets only the ephemeral Crux version without reconciling the workspace", async () => {
    const workflow = await readFile(WORKFLOW_PATH, "utf8");
    const sourcePackage = JSON.parse(await readFile(PACKAGE_PATH, "utf8")) as {
      version: string;
    };
    const formerCommandFixture = await mkdtemp(
      join(tmpdir(), "crux-former-version-"),
    );
    const fixtureRoot = await mkdtemp(join(tmpdir(), "crux-version-"));

    try {
      expect(sourcePackage.version).toBe("0.0.0");

      for (const repositoryPath of [
        "package.json",
        "bun.lock",
        "packages/conform/package.json",
        "packages/crux/package.json",
      ]) {
        await copyFixtureFile(formerCommandFixture, repositoryPath);
        await copyFixtureFile(fixtureRoot, repositoryPath);
      }

      const formerCommand = Bun.spawn(
        ["npm", "version", "0.1.0-alpha.1", "--no-git-tag-version"],
        {
          cwd: join(formerCommandFixture, "packages", "crux"),
          env: {
            ...process.env,
            npm_config_cache: join(formerCommandFixture, ".npm-cache"),
          },
          stderr: "pipe",
          stdout: "pipe",
        },
      );
      const [formerExitCode, formerStdout, formerStderr] = await Promise.all([
        formerCommand.exited,
        new Response(formerCommand.stdout).text(),
        new Response(formerCommand.stderr).text(),
      ]);
      expect(formerExitCode, formerStdout).not.toBe(0);
      expect(formerStderr).toContain("ERESOLVE unable to resolve dependency");
      expect(formerStderr).toContain("@clockwork-kitten/conform@0.0.0");
      expect(formerStderr).toContain("eslint-plugin-jsx-a11y@6.10.2");

      const cruxPackagePath = join(
        fixtureRoot,
        "packages",
        "crux",
        "package.json",
      );
      const fixturePackage = JSON.parse(
        await readFile(cruxPackagePath, "utf8"),
      ) as { scripts?: Record<string, string>; version: string };
      expect(fixturePackage.version).toBe("0.0.0");

      fixturePackage.scripts = {
        preversion:
          "node -e \"require('node:fs').writeFileSync('lifecycle-ran', '')\"",
      };
      await writeFile(
        cruxPackagePath,
        `${JSON.stringify(fixturePackage, undefined, 2)}\n`,
      );

      const beforeFiles = await listFixtureFiles(fixtureRoot);
      const rootPackageBefore = await readFile(
        join(fixtureRoot, "package.json"),
        "utf8",
      );
      const conformPackageBefore = await readFile(
        join(fixtureRoot, "packages", "conform", "package.json"),
        "utf8",
      );
      const lockBefore = await readFile(join(fixtureRoot, "bun.lock"), "utf8");

      expect(workflow.split(VERSION_COMMAND)).toHaveLength(2);
      expect(workflow).not.toContain(
        'npm version "$VERSION" --no-git-tag-version',
      );

      const child = Bun.spawn(["sh", "-c", VERSION_COMMAND], {
        cwd: dirname(cruxPackagePath),
        env: {
          ...process.env,
          VERSION: "0.1.0-alpha.1",
        },
        stderr: "pipe",
        stdout: "pipe",
      });
      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      expect(exitCode, `${stdout}\n${stderr}`).toBe(0);

      expect(await listFixtureFiles(fixtureRoot)).toEqual(beforeFiles);
      expect(await readFile(join(fixtureRoot, "package.json"), "utf8")).toBe(
        rootPackageBefore,
      );
      expect(
        await readFile(
          join(fixtureRoot, "packages", "conform", "package.json"),
          "utf8",
        ),
      ).toBe(conformPackageBefore);
      expect(await readFile(join(fixtureRoot, "bun.lock"), "utf8")).toBe(
        lockBefore,
      );

      const versionedPackage = JSON.parse(
        await readFile(cruxPackagePath, "utf8"),
      ) as { version: string };
      expect(versionedPackage.version).toBe("0.1.0-alpha.1");
    } finally {
      await Promise.all([
        rm(formerCommandFixture, { recursive: true }),
        rm(fixtureRoot, { recursive: true }),
      ]);
    }
  });
});
