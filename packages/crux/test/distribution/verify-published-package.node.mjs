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
  verifyPublishedPackage,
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

const registry = "https://registry.npmjs.org";
const { name, version } = METADATA;
const metadataUrl = `${registry}/@clockwork-kitten%2fcrux/${version}`;
const tarball = Buffer.from("controlled Crux tarball");
const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
const metadata = { ...METADATA, dist: { ...METADATA.dist, integrity } };
const absent = () =>
  Response.json(`version not found: ${version}`, { status: 404 });
const target = {
  code: "ETARGET",
  message: `No matching version found for ${name}@${version}.`,
};

function scenario(responses, overrides = {}) {
  let time = 0;
  const events = [];
  const logs = [];
  const signals = new Set();
  function publish() {
    events.push("publish");
    return { [name]: { id: `${name}@${version}`, integrity, name, version } };
  }
  const run = (input = {}) =>
    verifyPublishedPackage(
      {
        identity: FIXTURE_IDENTITY,
        publication: publish(),
        registry,
        version,
        ...input,
      },
      {
        loadRoot: async ({ retry }) => {
          assert.equal(retry, 0);
          events.push("root");
          return TRUSTED_ROOT;
        },
        log: (line) => {
          logs.push(line);
        },
        now: () => time,
        request: async (url, options) => {
          events.push([url, time]);
          assert.equal(options.redirect, "error");
          assert.ok(options.signal instanceof AbortSignal);
          signals.add(options.signal);
          const [response, duration = 0] = responses.shift();
          time += duration;
          return response;
        },
        verify: async (document, options) => {
          events.push("verify");
          assert.deepEqual(document, ATTESTATION);
          assert.deepEqual(options, { ...fixtureOptions(), integrity });
          return { subject: name };
        },
        wait: async (ms) => {
          time += ms;
        },
        ...overrides,
      },
    );
  return { events, logs, run, signals };
}

for (const [label, responses, starts] of [
  ["immediate", [], [0]],
  [
    "delayed",
    [
      [absent(), 250],
      [Response.json(target, { status: 404 }), 8000],
    ],
    [0, 6000, 14_000],
  ],
]) {
  test(`${label} visibility: one publication, only metadata repeats`, async () => {
    const proof = scenario([
      ...responses,
      [Response.json(metadata)],
      [new Response(tarball)],
      [Response.json(ATTESTATION)],
    ]);
    const result = await proof.run();
    assert.equal(result.integrity, integrity);
    assert.deepEqual(proof.events, [
      "publish",
      ...starts.map((ms) => [metadataUrl, ms]),
      [metadata.dist.tarball, starts.at(-1)],
      [metadata.dist.attestations.url, starts.at(-1)],
      "root",
      "verify",
    ]);
    assert.equal(proof.signals.size, 1);
    assert.ok(
      proof.logs
        .at(-1)
        .includes(
          `${metadataUrl} attempt=${starts.length}/31 elapsed=${starts.at(-1)}ms`,
        ),
    );
  });
}

test("sustained absence stops before a start at the deadline", async () => {
  const proof = scenario(Array.from({ length: 31 }, () => [absent()]));
  await assert.rejects(proof.run(), /retry budget exhausted/);
  assert.deepEqual(proof.events, [
    "publish",
    ...Array.from({ length: 30 }, (_, i) => [metadataUrl, i * 6000]),
  ]);
  assert.match(
    proof.logs.at(-1),
    /attempt=30\/31 elapsed=174000ms ABSENCE_EXHAUSTED/,
  );
});

test("slow reads consume the same budget through the last response", async () => {
  const proof = scenario([
    [absent(), 170_000],
    [Response.json(metadata), 5000],
    [new Response(tarball), 4000],
    [Response.json(ATTESTATION), 1000],
  ]);
  await assert.rejects(proof.run(), /deadline/);
  assert.deepEqual(proof.events, [
    "publish",
    [metadataUrl, 0],
    [metadataUrl, 170_000],
    [metadata.dist.tarball, 175_000],
    [metadata.dist.attestations.url, 179_000],
  ]);
  assert.equal(proof.signals.size, 1);
  assert.match(proof.logs.at(-1), /elapsed=180000ms .*deadline/);
});

for (const pending of ["ATTESTATION_READ", "TRUST_ROOT"]) {
  test(`the original deadline interrupts pending ${pending}`, async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers();
    const stalled = Promise.withResolvers();
    const hold = () => {
      started.resolve();
      return stalled.promise;
    };
    const body =
      pending === "ATTESTATION_READ"
        ? { json: hold, ok: true }
        : Response.json(ATTESTATION);
    let timeouts = 0;
    const proof = scenario(
      [[absent()], [Response.json(metadata)], [new Response(tarball)], [body]],
      {
        deadline: (ms) => {
          assert.equal(ms, 180_000);
          return controller.signal;
        },
        loadRoot: hold,
        onTimeout: () => {
          timeouts += 1;
        },
      },
    );
    const result = proof.run();
    await started.promise;
    assert.deepEqual(proof.signals, new Set([controller.signal]));
    controller.abort();
    assert.equal(timeouts, 1);
    assert.ok(proof.logs.at(-1).includes(`${pending}: deadline exceeded`));
    stalled.resolve(TRUSTED_ROOT);
    await assert.rejects(result, /deadline/);
    assert.deepEqual(proof.events, [
      "publish",
      [metadataUrl, 0],
      [metadataUrl, 6000],
      [metadata.dist.tarball, 6000],
      [metadata.dist.attestations.url, 6000],
    ]);
  });
}

test("reports distinct safe reasons without echoing arbitrary errors", async () => {
  for (const [response, code] of [
    [Response.json({ ...metadata, name: "private-value" }), "METADATA_INVALID"],
    [Response.json(METADATA), "RECEIPT_DIGEST_MISMATCH"],
    [Response.json({}, { status: 401 }), "METADATA_READ_HTTP_401"],
    [Response.json(metadata), "PROVENANCE_VERIFICATION"],
  ]) {
    const proof = scenario(
      [[response], [new Response(tarball)], [Response.json(ATTESTATION)]],
      {
        verify: () => {
          throw new Error("private-value");
        },
      },
    );
    await assert.rejects(proof.run());
    assert.equal(
      proof.logs.at(-1),
      `${metadataUrl} attempt=1/31 elapsed=0ms ${code}: verification failed`,
    );
    assert.doesNotMatch(proof.logs.join(" "), /private-value/);
    assert.equal(
      proof.events.length,
      code === "PROVENANCE_VERIFICATION" ? 5 : 2,
    );
  }
});

test("refuses missing or mismatched publication evidence before resolution", async () => {
  for (const input of [
    { registry: "https://example.org" },
    { version: "next" },
    { version: "0.1.0-alpha.2" },
    { publication: {} },
    {
      publication: {
        [name]: { id: `${name}@${version}`, integrity, name: "other", version },
      },
    },
  ]) {
    const proof = scenario([]);
    await assert.rejects(proof.run(input), /exact Crux publication/);
    assert.deepEqual(proof.events, ["publish"]);
    assert.match(
      proof.logs.at(-1),
      /attempt=0\/31 elapsed=0ms RECEIPT_INVALID/,
    );
  }
});

test("no retry for wrong targets, ambiguous absence, auth or malformed metadata", async () => {
  for (const response of [
    Response.json("version not found: 0.1.0-alpha.2", { status: 404 }),
    Response.json(
      { ...target, message: target.message.replace(name, "other") },
      { status: 404 },
    ),
    Response.json({ ...target, detail: "private-value" }, { status: 404 }),
    Response.json({ error: "Not found" }, { status: 404 }),
    ...[401, 403, 429, 500].map((status) => Response.json(target, { status })),
    new Response("private-value", { status: 404 }),
    Response.json({ ...metadata, name: "other" }),
    Response.json({ ...metadata, version: "next" }),
    Response.json({
      ...metadata,
      dist: { ...metadata.dist, tarball: "https://private-value@example.org" },
    }),
    Response.json(METADATA),
  ]) {
    const proof = scenario([[response]]);
    await assert.rejects(proof.run());
    assert.deepEqual(proof.events, ["publish", [metadataUrl, 0]]);
    assert.doesNotMatch(proof.logs.join(" "), /private-value/);
    assert.match(proof.logs.at(-1), /verification failed/);
  }
});

test("tarball, attestation and verification errors never restart resolution", async () => {
  for (const [responses, count] of [
    [[absent()], 2],
    [[new Response("wrong bytes")], 2],
    [[new Response(tarball), absent()], 3],
    [[new Response(tarball), Response.json(ATTESTATION)], 3],
  ]) {
    const proof = scenario(
      [[Response.json(metadata)], ...responses.map((response) => [response])],
      {
        verify: verifyAttestation,
      },
    );
    await assert.rejects(
      proof.run(),
      /unexpected HTTP|dist.integrity|provenance subject/,
    );
    assert.deepEqual(proof.events, [
      "publish",
      [metadataUrl, 0],
      [metadata.dist.tarball, 0],
      ...(count === 3 ? [[metadata.dist.attestations.url, 0]] : []),
      ...(count === 3 && responses.at(-1).ok ? ["root"] : []),
    ]);
  }
});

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
