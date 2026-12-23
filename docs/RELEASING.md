# Releasing — standards

How the studio standards home cuts releases. Consuming repos pin to tags published here, so
releases are deliberate and versioned. The `release` workflow (`.github/workflows/release.yml`)
automates the mechanics; a human still decides when and what to release.

## Cut a release

1. Make sure `main` is green — the `ci` workflow must pass on the commit you intend to release.
2. Go to **Actions → release → Run workflow**.
3. Fill in the inputs:
   - **version** — the new version, `vMAJOR.MINOR.PATCH` (e.g. `v0.2.0`). Must not already exist.
   - **ref** — the ref to release from (default `main`).
   - **skip-ci-check** — leave unchecked; only set it to release without a green `ci` run.
4. Run it. The workflow validates the inputs, verifies `ci` is green on the target commit, creates
   and pushes the annotated tag, publishes a GitHub Release with generated notes, and force-moves
   the major-line alias tag.

## Versioning policy

- Semantic-ish. Breaking changes to a reusable workflow's inputs, a shared config's rules, or the
  `conform` engine's CLI bump the **major**. During `0.x`, each **minor** may break — treat
  `v0.1` and `v0.2` as incompatible lines.
- Version tags are **immutable** — never re-point a `vX.Y.Z` tag once published.

## Alias tags (pin-to-a-line)

Alongside each immutable version tag, the workflow maintains one **moving** alias so consumers can
follow a line and pick up patches automatically:

- During `0.x`: the alias is `v0.MINOR` (e.g. releasing `v0.1.3` moves `v0.1` → `v0.1.3`).
- From `1.0` on: the alias is `vMAJOR` (e.g. releasing `v1.4.0` moves `v1` → `v1.4.0`).

The alias is derived from the released version, so releasing a patch on an older line moves only
that line's alias — it never drags a newer line backward.

## Consume paths

Pin to an exact version for maximum stability, or to the line alias for automatic patches:

```yaml
jobs:
  # Exact version — never changes until you bump it.
  markdown:
    uses: clockwork-kitten/standards/.github/workflows/markdown-conformance.yml@v0.1.0

  # Line alias — receives patch releases within the v0.1 line.
  hygiene:
    uses: clockwork-kitten/standards/.github/workflows/repo-hygiene.yml@v0.1
```

Upgrade across lines (`@v0.1` → `@v0.2`) deliberately, since a new minor may be breaking during
`0.x`.

## Publish a Crux prerelease

Crux has an independent package workflow at `.github/workflows/publish-crux.yml`. Changes under
`packages/crux/` run its exact tarball and Node.js 24/26 consumer matrix. Publication itself is a
manual `workflow_dispatch` from `main`; pull requests and ordinary pushes cannot enter the publish
job.

### GitHub release protections

The live repository settings are part of the release boundary, not assumptions made by the
workflow file. As verified through the GitHub REST API on 2026-11-24:

- `main` requires pull requests, conversation resolution, linear history, administrator
  enforcement, and strict passing checks named `conform`, `hygiene / required-files`, and
  `reusable-markdown / markdownlint`; force pushes and deletion are disabled.
- `crux-npm` requires reviewer `josephcarey`, permits that reviewer to approve their own
  deployment, disables administrator bypass, and limits deployments to protected branches. It
  therefore requires explicit reviewer approval and admits only protected `main` for this
  workflow. The environment API reported `can_admins_bypass: false` with these rules at
  `2026-11-24T04:13:24Z`.

Inspect the current settings rather than relying on this dated snapshot:

```sh
gh api repos/clockwork-kitten/standards/branches/main/protection
gh api repos/clockwork-kitten/standards/environments/crux-npm
```

The environment name is also part of the npm trusted-publisher identity and must match on both
sides. Branch protection is the source-review gate; environment approval is the separate release
gate.

### Configure permanent trusted publishing

An npm organization owner or package maintainer must open the package's
**Settings → Trusted Publisher** page, choose **GitHub Actions**, and enter:

- **Organization or user:** `clockwork-kitten`
- **Repository:** `standards`
- **Workflow filename:** `publish-crux.yml`
- **Environment name:** `crux-npm`
- **Allowed actions:** **Allow npm publish**

Leave dist-tag management disabled; this workflow supplies `next` as part of `npm publish` and
does not perform a separate dist-tag operation. The equivalent npm CLI configuration must include
`--allow-publish`.

Where npm marks a new trusted-publisher configuration as pending validation, complete the first
OIDC publication within two days or recreate the expired configuration. Then set
**Settings → Publishing access** to **Require two-factor authentication and disallow tokens**.

The permanent job grants only `contents: read` and `id-token: write`. npm exchanges the short-lived
GitHub OIDC identity directly; no registry credential is present.

### Release procedure

1. Confirm both `distribution / node-24` and `distribution / node-26` pass on protected `main`.
2. Go to **Actions → publish-crux → Run workflow**, select `main`, and enter a new prerelease.
   Stable versions and versions without a prerelease suffix are rejected.
3. Approve the `crux-npm` environment deployment.
4. Confirm the workflow summary records the exact registry metadata URL and fields
   (`version`, `dist.tarball`, `dist.integrity`, `dist.attestations.url`, and
   `dist.attestations.provenance.predicateType`) plus the cryptographically verified
   Sigstore/SLSA identity and attestation evidence. Verification requires certificate and Rekor
   transparency inclusion plus the exact protected workflow, repository name and numeric
   owner/repository IDs, ref, GitHub-hosted runner, trigger, and `crux-npm` environment identity.
   GitHub's current environment subject includes both names and IDs; the legacy names-only subject
   is not accepted. The certificate source commit and run-attempt URI must also match the
   non-overridable GitHub Actions context for the running publication job. A zero exit from
   `npm publish` alone is not success.
5. Verify the package page at
   `https://www.npmjs.com/package/@clockwork-kitten/crux/v/<version>` and its provenance badge.
   Keep the workflow run URL and the exact 45-file
   `packages/crux/test/distribution/tarball-files.json` manifest as release evidence.

npm versions are immutable. Never rerun the combined publish job to recover verification, even
if a registry read returns `404`. Retain the run URL, attempt log and last error; escalate to
maintainers to reconcile the publication and verify the existing artifact read-only. A new
release requires a new approved version. Releases use only the `next` dist-tag during 0.x.

### Initial production evidence

The initial release sequence completed on 2026-12-03/04 UTC. The evidence below deliberately
separates public or cryptographically verified facts from operator attestations about account-side
actions. npm package provenance authenticates the published artifact and its GitHub Actions
identity; it does not attest token lifecycle, GitHub secret deletion, npm form settings, manual
unpublishing, or manual dist-tag changes.

#### Public and cryptographically verified record

- [Run 47233324989](https://github.com/clockwork-kitten/standards/actions/runs/47233324989)
  reached signed provenance creation and published that statement to the transparency log, but
  npm rejected the registry `PUT` with `404 Scope not found`. The publish step failed, its
  post-publish verification step did not run, and `@clockwork-kitten/crux` remained absent from
  the public registry. The signed statement from this failed attempt is not evidence that a
  package artifact was published.
- After the scope correction described below,
  [run 47235231916](https://github.com/clockwork-kitten/standards/actions/runs/47235231916)
  created public `0.1.0-alpha.1` with provenance. Its public registry metadata and captured
  Sigstore fixture provide the artifact evidence.
- Repository changes landed as standards
  [`53937f3853e6f1474b29128477f9662b35e6e71a`](https://github.com/clockwork-kitten/standards/commit/53937f3853e6f1474b29128477f9662b35e6e71a),
  [`431bfaeadbf84cea37f698aee0ad5bfac30361fd`](https://github.com/clockwork-kitten/standards/commit/431bfaeadbf84cea37f698aee0ad5bfac30361fd),
  and
  [`a8335bd6a5c5d930e2610d6cd3db25612a7c4ce2`](https://github.com/clockwork-kitten/standards/commit/a8335bd6a5c5d930e2610d6cd3db25612a7c4ce2).
- [Tokenless OIDC run 47244076792](https://github.com/clockwork-kitten/standards/actions/runs/47244076792)
  published [`0.1.0-alpha.2`](https://www.npmjs.com/package/@clockwork-kitten/crux/v/0.1.0-alpha.2)
  from protected `main` commit
  `a8335bd6a5c5d930e2610d6cd3db25612a7c4ce2`. Node.js 24 and 26 distribution,
  release-check, publish, and cryptographic post-publish verification all succeeded; the obsolete
  bootstrap job skipped.
- The [public tarball](https://registry.npmjs.org/@clockwork-kitten/crux/-/crux-0.1.0-alpha.2.tgz)
  has 45 files, unpacked size `373536`, integrity
  `sha512-lOb+164amhZze/TKLZR5ARPud+RQr0NejfF57CehKnw1m6CuVbNzauJtb6bh7imunwYPTkSaFDQ8p6uCG+HBHQ==`,
  shasum `0e4903060f4c8f4539c18f61313b59d321cd92db`, and npm `gitHead`
  `a8335bd6a5c5d930e2610d6cd3db25612a7c4ce2`.
- The [npm attestation](https://registry.npmjs.org/-/npm/v1/attestations/@clockwork-kitten%2fcrux@0.1.0-alpha.2)
  is SLSA v1 in a Sigstore v0.3 bundle. Verification passed against Fulcio, certificate
  transparency, and Rekor, binding the package to GitHub Actions OIDC; the protected
  `publish-crux.yml@refs/heads/main` workflow; the `crux-npm` environment; run 47244076792,
  attempt 1; and the exact commit above. npm records the publisher as `GitHub Actions OIDC`.
- Public registry metadata currently lists only `0.1.0-alpha.1` and `0.1.0-alpha.2`; both `latest`
  and `next` resolve to `0.1.0-alpha.2`. This verifies the final public state, not the manual
  account actions that produced it.

#### Operator attestations and settings snapshots

The operator recorded the account-side sequence in this exact order. These statements are human
attestations, not claims authenticated by the npm package provenance:

1. Run 47233324989 used the initial short-lived token and failed because the npm scope did not
   exist; no package artifact was created.
2. The `clockwork-kitten` npm organization and scope were created.
3. The token used by the failed run was revoked and its temporary GitHub secret was deleted.
4. A fresh, short-lived token authorized for the new scope was installed as the temporary GitHub
   secret.
5. Run 47235231916 used that fresh token to create public `0.1.0-alpha.1`.
6. The successful bootstrap token was then revoked and the temporary GitHub secret was deleted.
   Current GitHub API snapshots show no npm secret in either the repository or `crux-npm`
   environment, while the repository workflow independently shows that no token publication path
   remains.
7. npm trusted publishing was configured for organization `clockwork-kitten`, repository
   `standards`, workflow `publish-crux.yml`, and environment `crux-npm`, with **Allow npm publish**
   enabled and dist-tag management disabled. The current GitHub environment settings independently
   show protected branches only, required reviewer `josephcarey`, self-review allowed, and
   administrator bypass disabled.
8. The accidental account-created placeholder `0.0.0-stage` was manually unpublished. npm 11 and
   12 rejected removal of `latest` with HTTP 400, so the approved cleanup manually moved `latest`
   to `0.1.0-alpha.2`.

Operational lessons from the sequence are permanent release constraints:

- `npm version` is workspace-coupled and can attempt unrelated dependency reconciliation. Mutate
  only `packages/crux/package.json` with `npm pkg set "version=$VERSION" --workspaces=false`; keep
  the committed source version at `0.0.0`, and re-pack after mutation.
- After npm succeeds, match its JSON result against public npm, the Crux name and the requested
  prerelease. Only an exact metadata `404` identifying that missing version or matching `ETARGET`
  may repeat. Starts are at least six seconds apart, at most 31 attempts, with no start at or
  beyond the shared 180-second deadline. Request and body time count. Tarball and attestation
  reads, digest checks against the publication and signed provenance verification run once.
  Ambiguous responses, authentication and verification failures stop immediately. On false
  recovery, timing risk or check drift, revert the verifier and workflow together by PR;
  never republish or bypass approval. Observe live behavior at the next authorized release.
- GitHub's current environment OIDC subject includes numeric owner and repository IDs as well as
  names. Verification must bind that numeric subject plus the workflow, protected ref, environment,
  run attempt, and source commit; do not accept the former names-only subject.
