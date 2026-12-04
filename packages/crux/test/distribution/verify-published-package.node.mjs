import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

import {
  CRUX_IDENTITY,
  CRUX_REPOSITORY,
  derUtf8String,
  githubActionsIdentity,
  githubEnvironmentSubject,
  verifyAttestation,
} from "./verify-published-package.mjs";

const require = createRequire(
  new URL("verifier/package.json", import.meta.url),
);
const { TrustedRoot } = require("@sigstore/protobuf-specs");

const FIXTURE_ROOT = new URL(
  "../fixtures/published-provenance/",
  import.meta.url,
);
const ATTESTATION_TEXT = await readFile(
  new URL("crux-0.1.0-alpha.1-attestation.json", FIXTURE_ROOT),
  "utf8",
);
const METADATA_TEXT = await readFile(
  new URL("crux-0.1.0-alpha.1-metadata.json", FIXTURE_ROOT),
  "utf8",
);
const TRUSTED_ROOT_TEXT = await readFile(
  new URL("sigstore-trusted-root.json", FIXTURE_ROOT),
  "utf8",
);
const ATTESTATION = JSON.parse(ATTESTATION_TEXT);
const METADATA = JSON.parse(METADATA_TEXT);
const PROVENANCE_EVIDENCE = JSON.parse(
  await readFile(new URL("provenance.json", FIXTURE_ROOT), "utf8"),
);
const TRUSTED_ROOT_JSON = JSON.parse(TRUSTED_ROOT_TEXT);
const TRUSTED_ROOT = TrustedRoot.fromJSON(TRUSTED_ROOT_JSON);
const FIXTURE_IDENTITY = githubActionsIdentity(
  PROVENANCE_EVIDENCE.githubActionsContext,
);

function fixtureOptions(identity = FIXTURE_IDENTITY) {
  return {
    identity,
    integrity: METADATA.dist.integrity,
    packageName: METADATA.name,
    trustedRoot: TRUSTED_ROOT,
    version: METADATA.version,
  };
}

function mutatedIdentity(oid, value) {
  return {
    ...FIXTURE_IDENTITY,
    oidClaims: { ...FIXTURE_IDENTITY.oidClaims, [oid]: value },
  };
}

function mutatePayload(document, mutate) {
  const copy = structuredClone(document);
  const envelope = provenanceAttestation(copy).bundle.dsseEnvelope;
  const statement = JSON.parse(
    Buffer.from(envelope.payload, "base64").toString("utf8"),
  );
  mutate(statement);
  envelope.payload = Buffer.from(JSON.stringify(statement)).toString("base64");
  return copy;
}

function provenanceAttestation(document) {
  const provenance = document.attestations.find(
    (attestation) =>
      attestation.predicateType === "https://slsa.dev/provenance/v1",
  );
  assert.ok(provenance);
  return provenance;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

test("verifies the captured Crux npm provenance and numeric repository identity", async () => {
  const result = await verifyAttestation(ATTESTATION, fixtureOptions());

  assert.equal(
    result.mediaType,
    "application/vnd.dev.sigstore.bundle.v0.3+json",
  );
  assert.equal(result.signerIdentity, FIXTURE_IDENTITY.certificateIdentity);
  assert.equal(
    result.commitSha,
    PROVENANCE_EVIDENCE.githubActionsContext.commitSha,
  );
  assert.equal(result.deploymentEnvironment, "crux-npm");
  assert.equal(
    result.runInvocation,
    PROVENANCE_EVIDENCE.sources.publicationRun,
  );
  assert.equal(result.transparencyLogEntries, 1);
  assert.deepEqual(
    derUtf8String("crux-npm"),
    Buffer.from([12, 8, ...Buffer.from("crux-npm")]),
  );
  assert.equal(
    CRUX_IDENTITY.oidClaims["1.3.6.1.4.1.57264.1.24"],
    githubEnvironmentSubject(CRUX_REPOSITORY, "crux-npm"),
  );
  assert.deepEqual(PROVENANCE_EVIDENCE.repositoryIdentity, CRUX_REPOSITORY);
  assert.equal(
    PROVENANCE_EVIDENCE.sources.publicationRun,
    "https://github.com/clockwork-kitten/standards/actions/runs/47235231916/attempts/1",
  );
  assert.equal(
    PROVENANCE_EVIDENCE.sha256.attestation,
    sha256(ATTESTATION_TEXT),
  );
  assert.equal(PROVENANCE_EVIDENCE.sha256.metadata, sha256(METADATA_TEXT));
  assert.equal(
    PROVENANCE_EVIDENCE.sha256.trustedRoot,
    sha256(TRUSTED_ROOT_TEXT),
  );
});

for (const [name, oid, value] of [
  [
    "repository URL",
    "1.3.6.1.4.1.57264.1.12",
    "https://github.com/clockwork-kitten/attacker",
  ],
  ["repository ID", "1.3.6.1.4.1.57264.1.15", "1357578342"],
  ["owner ID", "1.3.6.1.4.1.57264.1.17", "288158342"],
  ["commit", "1.3.6.1.4.1.57264.1.19", "0".repeat(40)],
  [
    "workflow signer",
    "1.3.6.1.4.1.57264.1.9",
    "https://github.com/clockwork-kitten/standards/.github/workflows/other.yml@refs/heads/main",
  ],
  ["ref", "1.3.6.1.4.1.57264.1.14", "refs/heads/attacker"],
  ["event", "1.3.6.1.4.1.57264.1.20", "pull_request"],
  [
    "run attempt",
    "1.3.6.1.4.1.57264.1.21",
    "https://github.com/clockwork-kitten/standards/actions/runs/47235231916/attempts/2",
  ],
  ["runner environment", "1.3.6.1.4.1.57264.1.11", "self-hosted"],
  [
    "OIDC subject",
    "1.3.6.1.4.1.57264.1.24",
    githubEnvironmentSubject(
      { ...CRUX_REPOSITORY, repositoryId: "1357578342" },
      "crux-npm",
    ),
  ],
  ["deployment environment", "1.3.6.1.4.1.57264.1.23", "Attacker"],
]) {
  test(`rejects a mismatched ${name} claim`, async () => {
    const identity = mutatedIdentity(oid, value);
    await assert.rejects(
      verifyAttestation(ATTESTATION, fixtureOptions(identity)),
      /invalid certificate extension/,
    );
  });
}

test("rejects the legacy textual GitHub OIDC subject", async () => {
  const identity = mutatedIdentity(
    "1.3.6.1.4.1.57264.1.24",
    "repo:clockwork-kitten/standards:environment:crux-npm",
  );
  await assert.rejects(
    verifyAttestation(ATTESTATION, fixtureOptions(identity)),
    /invalid certificate extension/,
  );
});

test("rejects invalid GitHub repository identity components", () => {
  assert.throws(
    () =>
      githubEnvironmentSubject(
        { ...CRUX_REPOSITORY, ownerId: "clockwork-kitten" },
        "crux-npm",
      ),
    /invalid GitHub repository ownerId/,
  );
});

test("requires trusted GitHub Actions production context", () => {
  assert.throws(
    () =>
      githubActionsIdentity({
        ...PROVENANCE_EVIDENCE.githubActionsContext,
        actions: "false",
      }),
    /requires GitHub Actions/,
  );
  assert.throws(
    () =>
      githubActionsIdentity({
        ...PROVENANCE_EVIDENCE.githubActionsContext,
        ref: "refs/heads/attacker",
      }),
    /unexpected GitHub Actions ref/,
  );
});

test("rejects a mismatched workflow SAN", async () => {
  await assert.rejects(
    verifyAttestation(
      ATTESTATION,
      fixtureOptions({
        ...FIXTURE_IDENTITY,
        certificateIdentityPattern: "attacker",
      }),
    ),
    /certificate identity error/,
  );
});

test("rejects a mismatched SLSA subject", async () => {
  await assert.rejects(
    verifyAttestation(ATTESTATION, {
      ...fixtureOptions(),
      packageName: "attacker",
    }),
    /provenance subject does not match/,
  );
});

test("rejects a mismatched SLSA digest", async () => {
  await assert.rejects(
    verifyAttestation(ATTESTATION, {
      ...fixtureOptions(),
      integrity: `sha512-${Buffer.alloc(64).toString("base64")}`,
    }),
    /provenance subject does not match/,
  );
});

test("rejects an altered signed SLSA subject", async () => {
  const mutated = mutatePayload(ATTESTATION, (statement) => {
    statement.subject[0].name = "pkg:npm/attacker@8.3.8";
  });
  await assert.rejects(
    verifyAttestation(mutated, fixtureOptions()),
    /DSSE payload hash mismatch/,
  );
});

test("rejects an altered signed SLSA digest", async () => {
  const mutated = mutatePayload(ATTESTATION, (statement) => {
    statement.subject[0].digest.sha512 = "0".repeat(128);
  });
  await assert.rejects(
    verifyAttestation(mutated, fixtureOptions()),
    /DSSE payload hash mismatch/,
  );
});

test("rejects an altered signature", async () => {
  const mutated = structuredClone(ATTESTATION);
  const signature =
    provenanceAttestation(mutated).bundle.dsseEnvelope.signatures[0];
  const bytes = Buffer.from(signature.sig, "base64");
  bytes[0] ^= 255;
  signature.sig = bytes.toString("base64");
  await assert.rejects(
    verifyAttestation(mutated, fixtureOptions()),
    /signature verification failed|timestamp could not be verified|tlog entry signature mismatch/,
  );
});

test("rejects legacy bundle media types", async () => {
  const mutated = structuredClone(ATTESTATION);
  provenanceAttestation(mutated).bundle.mediaType =
    "application/vnd.dev.sigstore.bundle+json;version=0.2";
  await assert.rejects(
    verifyAttestation(mutated, fixtureOptions()),
    /no Sigstore provenance bundle/,
  );
});

test("rejects missing transparency evidence", async () => {
  const mutated = structuredClone(ATTESTATION);
  provenanceAttestation(mutated).bundle.verificationMaterial.tlogEntries = [];
  await assert.rejects(
    verifyAttestation(mutated, fixtureOptions()),
    /expected 1 (timestamps|tlog entries), got 0/,
  );
});
