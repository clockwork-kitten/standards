import { createHash } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const require = createRequire(
  new URL("verifier/package.json", import.meta.url),
);
const { bundleFromJSON } = require("@sigstore/bundle");
const { getTrustedRoot } = require("@sigstore/tuf");
const {
  toSignedEntity,
  toTrustMaterial,
  Verifier,
} = require("@sigstore/verify");

const ATTESTATION_MEDIA_TYPE = "application/vnd.dev.sigstore.bundle.v0.3+json";
const CERTIFICATE_IDENTITY =
  "https://github.com/clockwork-kitten/standards/.github/workflows/publish-crux.yml@refs/heads/main";
const CERTIFICATE_IDENTITY_PATTERN = String.raw`^https://github\.com/clockwork-kitten/standards/\.github/workflows/publish-crux\.yml@refs/heads/main$`;
const CERTIFICATE_ISSUER = "https://token.actions.githubusercontent.com";
// GitHub REST repository identity; the captured provenance fixture records its source and date.
export const CRUX_REPOSITORY = {
  ownerId: "288158341",
  ownerLogin: "clockwork-kitten",
  repositoryId: "1357578341",
  repositoryName: "standards",
};
const DEPLOYMENT_ENVIRONMENT = "crux-npm";
export const CRUX_IDENTITY = {
  certificateIdentity: CERTIFICATE_IDENTITY,
  certificateIdentityPattern: CERTIFICATE_IDENTITY_PATTERN,
  certificateIssuer: CERTIFICATE_ISSUER,
  oidClaims: {
    "1.3.6.1.4.1.57264.1.9": CERTIFICATE_IDENTITY,
    "1.3.6.1.4.1.57264.1.11": "github-hosted",
    "1.3.6.1.4.1.57264.1.12": "https://github.com/clockwork-kitten/standards",
    "1.3.6.1.4.1.57264.1.14": "refs/heads/main",
    "1.3.6.1.4.1.57264.1.15": CRUX_REPOSITORY.repositoryId,
    "1.3.6.1.4.1.57264.1.17": CRUX_REPOSITORY.ownerId,
    "1.3.6.1.4.1.57264.1.18": CERTIFICATE_IDENTITY,
    "1.3.6.1.4.1.57264.1.20": "workflow_dispatch",
    "1.3.6.1.4.1.57264.1.23": DEPLOYMENT_ENVIRONMENT,
    "1.3.6.1.4.1.57264.1.24": githubEnvironmentSubject(
      CRUX_REPOSITORY,
      DEPLOYMENT_ENVIRONMENT,
    ),
  },
};
const GITHUB_ACTIONS_CONTEXT = {
  eventName: "workflow_dispatch",
  ref: "refs/heads/main",
  repository: "clockwork-kitten/standards",
  serverUrl: "https://github.com",
};
const PACKAGE_NAME = "@clockwork-kitten/crux";
const PACKAGE_PATH = "@clockwork-kitten%2fcrux";
const PROVENANCE_PREDICATE = "https://slsa.dev/provenance/v1";
const REGISTRY = "https://registry.npmjs.org";
const RETRY_DELAY_MS = 6000;
const REGISTRY_PROPAGATION_TIMEOUT_MS = 180_000;
const RETRY_COUNT =
  Math.floor(REGISTRY_PROPAGATION_TIMEOUT_MS / RETRY_DELAY_MS) + 1;

export function derUtf8String(value) {
  const bytes = Buffer.from(value, "utf8");
  return Buffer.concat([Buffer.from([12]), derLength(bytes.length), bytes]);
}

export function githubActionsIdentity(context) {
  for (const [field, expected] of Object.entries(GITHUB_ACTIONS_CONTEXT)) {
    if (context[field] !== expected) {
      throw new Error(
        `unexpected GitHub Actions ${field}: ${context[field] ?? ""}`,
      );
    }
  }
  if (context.actions !== "true") {
    throw new Error("published package verification requires GitHub Actions");
  }
  if (!/^[0-9a-f]{40}$/.test(context.commitSha ?? "")) {
    throw new Error(
      `invalid GitHub Actions commit SHA: ${context.commitSha ?? ""}`,
    );
  }
  if (!/^[1-9][0-9]*$/.test(context.runId ?? "")) {
    throw new Error(`invalid GitHub Actions run ID: ${context.runId ?? ""}`);
  }
  if (!/^[1-9][0-9]*$/.test(context.runAttempt ?? "")) {
    throw new Error(
      `invalid GitHub Actions run attempt: ${context.runAttempt ?? ""}`,
    );
  }
  const runInvocation = `${context.serverUrl}/${context.repository}/actions/runs/${context.runId}/attempts/${context.runAttempt}`;
  return {
    ...CRUX_IDENTITY,
    oidClaims: {
      ...CRUX_IDENTITY.oidClaims,
      "1.3.6.1.4.1.57264.1.19": context.commitSha,
      "1.3.6.1.4.1.57264.1.21": runInvocation,
    },
  };
}

export function githubActionsIdentityFromEnvironment(environment) {
  return githubActionsIdentity({
    actions: environment.GITHUB_ACTIONS,
    commitSha: environment.GITHUB_SHA,
    eventName: environment.GITHUB_EVENT_NAME,
    ref: environment.GITHUB_REF,
    repository: environment.GITHUB_REPOSITORY,
    runAttempt: environment.GITHUB_RUN_ATTEMPT,
    runId: environment.GITHUB_RUN_ID,
    serverUrl: environment.GITHUB_SERVER_URL,
  });
}

export function githubEnvironmentSubject(repository, environment) {
  for (const [field, value] of Object.entries(repository)) {
    const pattern = field.endsWith("Id")
      ? /^[1-9][0-9]*$/
      : /^[A-Za-z0-9_.-]+$/;
    if (!pattern.test(value)) {
      throw new Error(`invalid GitHub repository ${field}: ${value}`);
    }
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(environment)) {
    throw new Error(`invalid GitHub deployment environment: ${environment}`);
  }
  return `repo:${repository.ownerLogin}@${repository.ownerId}/${repository.repositoryName}@${repository.repositoryId}:environment:${environment}`;
}

export async function verifyAttestation(
  document,
  {
    identity = CRUX_IDENTITY,
    integrity,
    packageName = PACKAGE_NAME,
    trustedRoot,
    version,
  },
) {
  const provenance = document.attestations?.find(
    (attestation) => attestation.predicateType === PROVENANCE_PREDICATE,
  );
  if (provenance?.bundle?.mediaType !== ATTESTATION_MEDIA_TYPE) {
    throw new Error(
      "npm attestation response has no Sigstore provenance bundle",
    );
  }

  const verifier = new Verifier(
    toTrustMaterial(trustedRoot ?? (await getTrustedRoot())),
    {
      ctlogThreshold: 1,
      tlogThreshold: 1,
    },
  );
  const signer = verifier.verify(
    toSignedEntity(bundleFromJSON(provenance.bundle)),
    verificationPolicy(identity),
  );

  const envelope = provenance.bundle.dsseEnvelope;
  if (envelope?.payloadType !== "application/vnd.in-toto+json") {
    throw new Error("npm provenance bundle has no signed in-toto envelope");
  }

  const statement = JSON.parse(
    Buffer.from(envelope.payload, "base64").toString("utf8"),
  );
  const expectedSubject = packagePurl(packageName, version);
  const expectedDigest = Buffer.from(
    integrity.slice("sha512-".length),
    "base64",
  ).toString("hex");
  const subject = statement.subject?.find(
    (candidate) => candidate.name === expectedSubject,
  );
  if (
    statement._type !== "https://in-toto.io/Statement/v1" ||
    statement.predicateType !== PROVENANCE_PREDICATE ||
    subject?.digest?.sha512 !== expectedDigest
  ) {
    throw new Error(
      "npm provenance subject does not match the published tarball",
    );
  }

  return {
    certificateIdentity: identity.certificateIdentity,
    certificateIssuer: identity.certificateIssuer,
    commitSha: identity.oidClaims["1.3.6.1.4.1.57264.1.19"],
    deploymentEnvironment: identity.oidClaims["1.3.6.1.4.1.57264.1.23"],
    mediaType: provenance.bundle.mediaType,
    predicateType: provenance.predicateType,
    runInvocation: identity.oidClaims["1.3.6.1.4.1.57264.1.21"],
    signerIdentity: signer.identity?.subjectAlternativeName,
    subject: expectedSubject,
    transparencyLogEntries:
      provenance.bundle.verificationMaterial?.tlogEntries?.length ?? 0,
  };
}

export async function verifyPublishedPackage(
  { identity, publication, receiptPath, registry, version },
  {
    deadline = AbortSignal.timeout,
    loadRoot = getTrustedRoot,
    log = console.error,
    now = () => performance.now(),
    onTimeout,
    request = fetch,
    verify = verifyAttestation,
    // Node timers truncate to milliseconds and may wake slightly early.
    wait = (ms, signal) => sleep(ms + 1, undefined, { signal }),
  } = {},
) {
  const isValidVersion =
    typeof version === "string" &&
    /^0\.[0-9]+\.[0-9]+-[0-9A-Za-z-][0-9A-Za-z.-]*$/.test(version) &&
    !version.includes("..") &&
    !version.endsWith(".");
  const metadataUrl = `${REGISTRY}/${PACKAGE_PATH}/${isValidVersion ? version : "<invalid>"}`;
  const start = now();
  const signal = deadline(REGISTRY_PROPAGATION_TIMEOUT_MS);
  const elapsed = () => now() - start;
  const remaining = () => REGISTRY_PROPAGATION_TIMEOUT_MS - elapsed();
  let attempt = 0;
  let phase = "RECEIPT_INVALID";
  const report = (message) =>
    log(
      `${metadataUrl} attempt=${attempt}/${RETRY_COUNT} elapsed=${Math.floor(elapsed())}ms ${phase}: ${message}`,
    );
  const checkDeadline = () => {
    if (signal.aborted || remaining() <= 0) {
      throw new Error("registry proof deadline exceeded");
    }
  };
  const read = async (url, isBinary = false) => {
    checkDeadline();
    const response = await request(url, {
      headers: {
        accept: isBinary ? "application/octet-stream" : "application/json",
      },
      redirect: "error",
      signal,
    });
    checkDeadline();
    if (!response.ok) {
      phase += `_HTTP_${response.status}`;
      if (
        url === metadataUrl &&
        response.status === 404 &&
        isMissingVersion(await response.json(), version)
      ) {
        checkDeadline();
        return;
      }
      throw new Error(`unexpected HTTP ${response.status}`);
    }
    const result = isBinary
      ? Buffer.from(await response.arrayBuffer())
      : await response.json();
    checkDeadline();
    return result;
  };

  // TUF can make multiple requests and has no proof-wide AbortSignal.
  const timeout = () => {
    report("deadline exceeded");
    onTimeout?.();
  };
  signal.addEventListener("abort", timeout, { once: true });
  try {
    const receipt = receiptPath
      ? JSON.parse(await readFile(receiptPath, "utf8"))
      : publication;
    const published = receipt?.[PACKAGE_NAME];
    if (
      registry !== REGISTRY ||
      !isValidVersion ||
      Object.keys(receipt ?? {}).length !== 1 ||
      published?.name !== PACKAGE_NAME ||
      published.version !== version ||
      published.id !== `${PACKAGE_NAME}@${version}` ||
      !/^sha512-[A-Za-z0-9+/]{86}==$/.test(published.integrity)
    ) {
      throw new Error(
        "expected a successful exact Crux publication on public npm",
      );
    }
    phase = "ACTIONS_IDENTITY";
    const expectedIdentity =
      identity ?? githubActionsIdentityFromEnvironment(process.env);
    let metadata;
    for (attempt = 1; attempt <= RETRY_COUNT; attempt += 1) {
      checkDeadline();
      phase = "METADATA_READ";
      report("resolving");
      const started = now();
      metadata = await read(metadataUrl);
      if (metadata !== undefined) break;
      report("exact version absent");
      const nextStart = started + RETRY_DELAY_MS;
      if (
        attempt === RETRY_COUNT ||
        nextStart >= start + REGISTRY_PROPAGATION_TIMEOUT_MS
      ) {
        phase = "ABSENCE_EXHAUSTED";
        throw new Error("exact version absent; retry budget exhausted");
      }
      phase = "RETRY_TIMER";
      const delay = Math.ceil(nextStart - now());
      if (delay > 0) await wait(delay, signal);
      if (now() < nextStart) throw new Error("retry timer returned early");
    }

    phase = "METADATA_INVALID";
    const fields = verifyMetadata(metadata, version);
    if (fields.integrity !== published.integrity) {
      phase = "RECEIPT_DIGEST_MISMATCH";
      throw new Error("registry integrity differs from npm publish");
    }
    phase = "TARBALL_READ";
    const tarballBytes = await read(fields.tarball, true);
    phase = "TARBALL_DIGEST_MISMATCH";
    const actualIntegrity = `sha512-${createHash("sha512")
      .update(tarballBytes)
      .digest("base64")}`;
    if (actualIntegrity !== fields.integrity) {
      throw new Error("published tarball does not match dist.integrity");
    }
    phase = "ATTESTATION_READ";
    const document = await read(fields.attestationUrl);
    phase = "TRUST_ROOT";
    checkDeadline();
    const available = Math.floor(remaining());
    const trustedRoot = await loadRoot({
      retry: 0,
      timeout: Math.min(5000, available),
    });
    checkDeadline();
    phase = "PROVENANCE_VERIFICATION";
    const attestation = await verify(document, {
      identity: expectedIdentity,
      integrity: fields.integrity,
      packageName: PACKAGE_NAME,
      trustedRoot,
      version,
    });
    checkDeadline();
    report("verified");
    return { attestation, metadataUrl, version, ...fields };
  } catch (error) {
    if (!signal.aborted) {
      report(remaining() <= 0 ? "deadline exceeded" : "verification failed");
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", timeout);
  }
}

function derLength(length) {
  if (length < 128) {
    return Buffer.from([length]);
  }
  const bytes = [];
  for (let remaining = length; remaining > 0; remaining >>= 8) {
    bytes.unshift(remaining & 255);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function isMissingVersion(body, version) {
  return (
    body === `version not found: ${version}` ||
    (body?.code === "ETARGET" &&
      body.message ===
        `No matching version found for ${PACKAGE_NAME}@${version}.` &&
      Object.keys(body).length === 2)
  );
}

function packagePurl(packageName, version) {
  const encodedName = packageName.startsWith("@")
    ? `%40${packageName.slice(1)}`
    : packageName;
  return `pkg:npm/${encodedName}@${version}`;
}

function requireNonEmpty(value, field) {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`registry metadata is missing ${field}`);
  }
  return value;
}

function verificationPolicy(identity) {
  return {
    extensions: { issuer: identity.certificateIssuer },
    oids: Object.entries(identity.oidClaims).map(([oid, value]) => ({
      oid: { id: oid.split(".").map(Number) },
      value: derUtf8String(value),
    })),
    subjectAlternativeName: identity.certificateIdentityPattern,
  };
}

function verifyMetadata(metadata, version) {
  if (metadata.name !== PACKAGE_NAME || metadata.version !== version) {
    throw new Error(
      "registry metadata does not identify the exact package version",
    );
  }

  const tarball = requireNonEmpty(metadata.dist?.tarball, "dist.tarball");
  const integrity = requireNonEmpty(metadata.dist?.integrity, "dist.integrity");
  const attestationUrl = requireNonEmpty(
    metadata.dist?.attestations?.url,
    "dist.attestations.url",
  );
  const predicateType = requireNonEmpty(
    metadata.dist?.attestations?.provenance?.predicateType,
    "dist.attestations.provenance.predicateType",
  );
  const expectedAttestationUrl = `${REGISTRY}/-/npm/v1/attestations/${PACKAGE_PATH}@${version}`;

  if (attestationUrl !== expectedAttestationUrl) {
    throw new Error(`unexpected npm attestation URL: ${attestationUrl}`);
  }
  const expectedTarball = `${REGISTRY}/@clockwork-kitten/crux/-/crux-${version}.tgz`;
  if (tarball !== expectedTarball) {
    throw new Error(`unexpected npm tarball URL: ${tarball}`);
  }
  if (predicateType !== PROVENANCE_PREDICATE) {
    throw new Error(`unexpected provenance predicate: ${predicateType}`);
  }
  if (!/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(integrity)) {
    throw new Error("dist.integrity is not a single sha512 digest");
  }

  return { attestationUrl, integrity, predicateType, tarball };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const version = process.argv[2];
  if (!version || !process.argv[3]) {
    throw new Error(
      "usage: verify-published-package.mjs <version> <publication.json>",
    );
  }

  let evidence;
  try {
    evidence = await verifyPublishedPackage(
      {
        receiptPath: process.argv[3],
        registry: process.env.PUBLISHED_REGISTRY,
        version,
      },
      // eslint-disable-next-line unicorn/no-process-exit -- The CLI must stop even during non-abortable TUF requests.
      { onTimeout: () => process.exit(1) },
    );
  } catch {
    // Registry and client exceptions can contain credentials or response bodies.
    throw new Error(
      "Crux publication result invalid or registry proof failed; see phase log",
    );
  }
  const output = JSON.stringify(evidence, undefined, 2);
  console.log(output);

  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      [
        "## Verified published Crux",
        "",
        `- npm: https://www.npmjs.com/package/${PACKAGE_NAME}/v/${version}`,
        `- Registry metadata: ${evidence.metadataUrl}`,
        `- Tarball: ${evidence.tarball}`,
        `- Attestations: ${evidence.attestationUrl}`,
        "",
        "```json",
        output,
        "```",
        "",
      ].join("\n"),
    );
  }
}
