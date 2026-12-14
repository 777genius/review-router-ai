import { createHash } from "node:crypto";
import {
  reviewActionV2PublishedProtocolVersion,
  reviewActionV2PublishedSchemaDigest,
} from "@reviewrouter/protocol-review-action-v2";

type Revision = Readonly<{
  readonly mergeRequestIid: string;
  readonly headSha: string;
  readonly targetBranch: string;
  readonly targetSha: string;
  readonly mergeBaseSha: string;
}>;

export type GitLabReviewRunAuthorization = Readonly<{
  /** A restored run must resume its persisted execution, never start a fresh one. */
  readonly status: "authorized" | "restored";
  readonly authorizationId: string;
  readonly authorizationToken: string;
  readonly producerReleaseId: string;
  readonly protocolLimitsProfileId: string;
  readonly operationalSloProfileId: string;
  readonly mutationEpoch: string;
  readonly expiresAt: string;
  readonly facts: Readonly<Record<string, unknown>>;
  readonly authorizationFactsCanonicalJson: string;
  readonly protocolLimitsCanonicalJson: string;
}>;

export type GitLabReviewRuntimeConfig = Readonly<{
  protocolVersion: 1;
  configVersion: number;
  runtimeEnv: Readonly<Record<string, string>>;
}>;

/** Revalidate the protected job for every V2 authorization renewal. */
export async function renewGitLabReviewRun(input: {
  readonly apiUrl: string;
  readonly idToken: string;
  readonly jobToken: string;
  readonly requestId: string;
  readonly revision: Revision;
  readonly authorizationId: string;
  readonly authorizationToken: string;
  readonly idempotencyKey: string;
  readonly renewalRequestId: string;
  readonly requestedTtlMs: number;
  readonly mutationEpoch: string;
  readonly fetchImpl?: typeof fetch;
}) {
  const origin = apiOrigin(input.apiUrl);
  if (
    !validSecret(input.idToken, 16_384) ||
    !validSecret(input.jobToken, 4_096) ||
    !/^(?:review-request-[a-f0-9]{64}|(?:review-request-)?[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/u.test(
      input.requestId,
    ) ||
    !positiveId(input.revision.mergeRequestIid) ||
    ![
      input.revision.headSha,
      input.revision.targetSha,
      input.revision.mergeBaseSha,
    ].every(isSha) ||
    !/^[^\u0000-\u0020\u007f]{1,255}$/u.test(input.revision.targetBranch) ||
    !identifier(input.authorizationId) ||
    !/^[A-Za-z0-9._~-]{1,16377}$/u.test(input.authorizationToken) ||
    !identifier(input.idempotencyKey) ||
    !identifier(input.renewalRequestId) ||
    !Number.isSafeInteger(input.requestedTtlMs) ||
    input.requestedTtlMs < 1 ||
    input.requestedTtlMs > 21_600_000 ||
    !/^(0|[1-9][0-9]{0,19})$/u.test(input.mutationEpoch)
  )
    throw new Error("gitlab_review_run_renewal_input_invalid");
  const body = JSON.stringify({
    idToken: input.idToken,
    jobToken: input.jobToken,
    requestId: input.requestId,
    ...input.revision,
    authorizationId: input.authorizationId,
    authorizationToken: input.authorizationToken,
    idempotencyKey: input.idempotencyKey,
    renewalRequestId: input.renewalRequestId,
    requestedTtlMs: input.requestedTtlMs,
  });
  const request = () =>
    (input.fetchImpl ?? fetch)(
      `${origin}/api/gitlab/action/v1/review-run/renew`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body,
      },
    );
  let response: Response;
  try {
    try {
      response = await request();
    } catch {
      response = await request();
    }
    if ([502, 503, 504].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      response = await request();
    }
  } catch {
    throw new Error("gitlab_review_run_renewal_unavailable");
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw new Error("gitlab_review_run_renewal_unavailable");
  }
  const value = await boundedJson(response);
  if (
    !isRecord(value) ||
    value.protocolVersion !== reviewActionV2PublishedProtocolVersion ||
    value.schemaDigest !== reviewActionV2PublishedSchemaDigest ||
    typeof value.serverTime !== "string" ||
    !Number.isFinite(Date.parse(value.serverTime)) ||
    !isRecord(value.result)
  )
    throw new Error("gitlab_review_run_renewal_invalid");
  const result = value.result;
  if (
    (result.status !== "renewed" && result.status !== "restored") ||
    result.authorizationId !== input.authorizationId ||
    !validSecret(result.authorizationToken, 16_384) ||
    !/^[A-Za-z0-9._~-]+$/u.test(result.authorizationToken) ||
    result.mutationEpoch !== input.mutationEpoch ||
    typeof result.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(result.expiresAt)) ||
    Date.parse(result.expiresAt) <= Date.parse(value.serverTime)
  )
    throw new Error("gitlab_review_run_renewal_invalid");
  return Object.freeze({
    serverTime: value.serverTime,
    result: Object.freeze({
      status: result.status,
      authorizationId: result.authorizationId,
      authorizationToken: result.authorizationToken,
      mutationEpoch: result.mutationEpoch,
      expiresAt: result.expiresAt,
    }),
  });
}

/** Read the frozen run configuration using only the scoped run capability. */
export async function fetchGitLabReviewRuntimeConfig(input: {
  readonly apiUrl: string;
  readonly authorizationToken: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<GitLabReviewRuntimeConfig> {
  const origin = apiOrigin(input.apiUrl);
  if (!/^[A-Za-z0-9._~-]{1,16377}$/u.test(input.authorizationToken))
    throw new Error("gitlab_review_runtime_config_invalid");
  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(
      `${origin}/api/gitlab/action/v1/review-run/runtime-config`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          authorization: `Bearer ${input.authorizationToken}`,
        },
        body: "{}",
      },
    );
  } catch {
    throw new Error("gitlab_review_runtime_config_unavailable");
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw new Error("gitlab_review_runtime_config_unavailable");
  }
  let value: unknown;
  try {
    value = await boundedJson(response);
  } catch {
    throw new Error("gitlab_review_runtime_config_invalid");
  }
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join(",") !==
      "configVersion,protocolVersion,runtimeEnv" ||
    value.protocolVersion !== 1 ||
    !Number.isSafeInteger(value.configVersion) ||
    Number(value.configVersion) < 1 ||
    !isRecord(value.runtimeEnv)
  )
    throw new Error("gitlab_review_runtime_config_invalid");
  const entries = Object.entries(value.runtimeEnv);
  if (
    entries.length > 256 ||
    entries.some(
      ([key, item]) =>
        !/^[A-Z_][A-Z0-9_]{0,127}$/u.test(key) ||
        (key !== "TARGET_TOKENS_PER_BATCH" &&
          /TOKEN|SECRET|PASSWORD|PRIVATE_KEY|API_KEY|AUTH_JSON/u.test(key)) ||
        typeof item !== "string" ||
        item.includes("\u0000"),
    )
  )
    throw new Error("gitlab_review_runtime_config_invalid");
  const runtimeEnv = Object.fromEntries(entries) as Record<string, string>;
  const profile = runtimeEnv.REVIEW_ROUTER_AGENT_PROFILE_JSON;
  const digest = runtimeEnv.REVIEW_ROUTER_AGENT_PROFILE_DIGEST;
  if (
    !profile ||
    !digest ||
    !/^[a-f0-9]{64}$/u.test(digest) ||
    createHash("sha256").update(profile, "utf8").digest("hex") !== digest ||
    !parseCanonicalObject(profile)
  )
    throw new Error("gitlab_review_runtime_config_invalid");
  return Object.freeze({
    protocolVersion: 1,
    configVersion: Number(value.configVersion),
    runtimeEnv: Object.freeze(runtimeEnv),
  });
}

/** Exchange protected-job identity for an exact-run capability kept in the parent process. */
export async function authorizeGitLabReviewRun(input: {
  readonly apiUrl: string;
  readonly idToken: string;
  readonly jobToken: string;
  readonly requestId: string;
  readonly pipelineId: string;
  readonly jobId: string;
  readonly revision: Revision;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => Date;
}): Promise<GitLabReviewRunAuthorization | { readonly skipped: true }> {
  const origin = apiOrigin(input.apiUrl);
  if (
    !validSecret(input.idToken, 16_384) ||
    !validSecret(input.jobToken, 4_096) ||
    !/^(?:review-request-[a-f0-9]{64}|(?:review-request-)?[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/u.test(
      input.requestId,
    ) ||
    !positiveId(input.pipelineId) ||
    !positiveId(input.jobId) ||
    !positiveId(input.revision.mergeRequestIid) ||
    ![
      input.revision.headSha,
      input.revision.targetSha,
      input.revision.mergeBaseSha,
    ].every(isSha) ||
    !/^[^\u0000-\u0020\u007f]{1,255}$/u.test(input.revision.targetBranch)
  )
    throw new Error("gitlab_review_run_authorization_input_invalid");
  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(
      `${origin}/api/gitlab/action/v1/review-run/authorize`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          idToken: input.idToken,
          jobToken: input.jobToken,
          requestId: input.requestId,
          ...input.revision,
        }),
      },
    );
  } catch {
    throw new Error("gitlab_review_run_authorization_unavailable");
  }
  if (![200, 201, 422].includes(response.status)) {
    await response.body?.cancel().catch(() => {});
    throw new Error("gitlab_review_run_authorization_unavailable");
  }
  const value = await boundedJson(response);
  if (
    response.status === 422 &&
    isRecord(value) &&
    isRecord(value.error) &&
    value.error.code === "gitlab_review_size_exceeded"
  )
    return { skipped: true };
  if (response.status !== 200 && response.status !== 201)
    throw new Error("gitlab_review_run_authorization_unavailable");
  if (
    !isRecord(value) ||
    value.protocolVersion !== reviewActionV2PublishedProtocolVersion ||
    value.schemaDigest !== reviewActionV2PublishedSchemaDigest ||
    !isRecord(value.result)
  )
    throw new Error("gitlab_review_run_authorization_invalid");
  const result = value.result;
  const now = (input.now ?? (() => new Date()))().getTime();
  if (
    typeof result.authorizationFactsCanonicalJson !== "string" ||
    (result.status !== "authorized" && result.status !== "restored") ||
    (result.status === "authorized"
      ? response.status !== 201
      : response.status !== 200) ||
    !validSecret(result.authorizationToken, 16_384) ||
    !identifier(result.authorizationId) ||
    !identifier(result.producerReleaseId) ||
    !identifier(result.protocolLimitsProfileId) ||
    !identifier(result.operationalSloProfileId) ||
    typeof result.mutationEpoch !== "string" ||
    !/^(0|[1-9][0-9]{0,19})$/u.test(result.mutationEpoch) ||
    typeof result.expiresAt !== "string" ||
    !Number.isFinite(now) ||
    !Number.isFinite(Date.parse(result.expiresAt)) ||
    Date.parse(result.expiresAt) <= now ||
    typeof result.protocolLimitsCanonicalJson !== "string" ||
    !validLimits(result.protocolLimitsCanonicalJson)
  )
    throw new Error("gitlab_review_run_authorization_invalid");
  const facts = parseCanonicalObject(result.authorizationFactsCanonicalJson);
  if (
    !facts ||
    Object.keys(facts).sort().join(",") !==
      [
        "workspaceId",
        "repositoryConnectionId",
        "scmRepositoryIdentityId",
        "pullRequestNumber",
        "sourceRunId",
        "sourceRunAttempt",
        "baseSha",
        "mergeBaseSha",
        "headSha",
        "reviewRevisionHash",
        "trustDomain",
        "providerVoteLanes",
        "producerReleaseId",
        "selectedProtocolVersion",
        "schemaDigest",
        "workflowIdentityHash",
      ]
        .sort()
        .join(",") ||
    !identifier(facts.workspaceId) ||
    !identifier(facts.repositoryConnectionId) ||
    !identifier(facts.scmRepositoryIdentityId) ||
    facts.pullRequestNumber !== Number(input.revision.mergeRequestIid) ||
    facts.sourceRunId !== input.pipelineId ||
    facts.sourceRunAttempt !== input.jobId ||
    facts.baseSha !== input.revision.targetSha ||
    facts.mergeBaseSha !== input.revision.mergeBaseSha ||
    facts.headSha !== input.revision.headSha ||
    facts.trustDomain !== "trusted_managed" ||
    facts.producerReleaseId !== result.producerReleaseId ||
    facts.selectedProtocolVersion !== "review_action_v2" ||
    facts.schemaDigest !== reviewActionV2PublishedSchemaDigest ||
    typeof facts.workflowIdentityHash !== "string" ||
    !/^[a-f0-9]{64}$/u.test(facts.workflowIdentityHash) ||
    typeof facts.reviewRevisionHash !== "string" ||
    !/^[a-f0-9]{64}$/u.test(facts.reviewRevisionHash) ||
    !Array.isArray(facts.providerVoteLanes) ||
    facts.providerVoteLanes.length < 1 ||
    facts.providerVoteLanes.length > 16 ||
    facts.providerVoteLanes.some(
      (lane) =>
        !isRecord(lane) ||
        Object.keys(lane).sort().join(",") !==
          "providerKind,providerVoteIdentityHash" ||
        !["codex", "claude_code", "openrouter", "ocr"].includes(
          String(lane.providerKind),
        ) ||
        typeof lane.providerVoteIdentityHash !== "string" ||
        !/^[a-f0-9]{64}$/u.test(lane.providerVoteIdentityHash),
    )
  )
    throw new Error("gitlab_review_run_authorization_invalid");
  const revisionHash = createHash("sha256")
    .update(
      canonical({
        workspaceId: facts.workspaceId,
        repositoryConnectionId: facts.repositoryConnectionId,
        scmRepositoryIdentityId: facts.scmRepositoryIdentityId,
        pullRequestNumber: facts.pullRequestNumber,
        baseSha: facts.baseSha,
        mergeBaseSha: facts.mergeBaseSha,
        headSha: facts.headSha,
      }),
    )
    .digest("hex");
  if (revisionHash !== facts.reviewRevisionHash)
    throw new Error("gitlab_review_run_authorization_invalid");
  return Object.freeze({
    status: result.status,
    authorizationId: result.authorizationId,
    authorizationToken: result.authorizationToken,
    producerReleaseId: result.producerReleaseId,
    protocolLimitsProfileId: result.protocolLimitsProfileId,
    operationalSloProfileId: result.operationalSloProfileId,
    mutationEpoch: result.mutationEpoch,
    expiresAt: result.expiresAt,
    facts: Object.freeze({ ...facts }),
    authorizationFactsCanonicalJson: result.authorizationFactsCanonicalJson,
    protocolLimitsCanonicalJson: result.protocolLimitsCanonicalJson,
  });
}

const limitKeys = [
  "maxWorkSlots",
  "maxAttemptsPerSlot",
  "maxObservationBytes",
  "maxObservationFindings",
  "maxProjectionBytes",
  "maxProjectionFindings",
  "maxPublicationOperations",
  "maxPublicationChunks",
  "maxPublicationBodyBytes",
  "maxRequestBatchSize",
  "maxLeaseDurationMs",
  "maxResultReportDurationMs",
  "maxReconciliationDurationMs",
];
function validLimits(raw: string): boolean {
  try {
    if (Buffer.byteLength(raw) > 8_192) return false;
    const value: unknown = JSON.parse(raw);
    return (
      isRecord(value) &&
      Object.keys(value).sort().join(",") === [...limitKeys].sort().join(",") &&
      limitKeys.every(
        (key) => Number.isSafeInteger(value[key]) && Number(value[key]) > 0,
      ) &&
      canonical(value) === raw
    );
  } catch {
    return false;
  }
}
function apiOrigin(raw: string): string {
  try {
    const url = new URL(raw);
    const loopback =
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      (url.protocol !== "https:" && !loopback) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.pathname !== "/" && url.pathname !== "")
    )
      throw new Error();
    return url.origin;
  } catch {
    throw new Error("gitlab_review_run_api_url_invalid");
  }
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function validSecret(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= max &&
    value === value.trim() &&
    !/[\r\n]/u.test(value)
  );
}
function identifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)
  );
}
function positiveId(value: string): boolean {
  return (
    /^[1-9][0-9]{0,15}$/u.test(value) && Number.isSafeInteger(Number(value))
  );
}
function isSha(value: string): boolean {
  return /^[a-f0-9]{40}$/u.test(value);
}
function canonical(value: unknown): string {
  const sort = (item: unknown): unknown =>
    Array.isArray(item)
      ? item.map(sort)
      : isRecord(item)
        ? Object.fromEntries(
            Object.entries(item)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, entry]) => [key, sort(entry)]),
          )
        : item;
  return JSON.stringify(sort(value));
}
function parseCanonicalObject(raw: string): Record<string, unknown> | null {
  try {
    if (Buffer.byteLength(raw) > 32_768) return null;
    const value: unknown = JSON.parse(raw);
    return isRecord(value) && canonical(value) === raw ? value : null;
  } catch {
    return null;
  }
}
async function boundedJson(response: Response): Promise<unknown> {
  try {
    if (!response.body) throw new Error();
    const reader = response.body.getReader(),
      decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "",
      size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 131_072) throw new Error();
        text += decoder.decode(part.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      await reader.cancel().catch(() => {});
    }
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("gitlab_review_run_authorization_invalid");
  }
}
