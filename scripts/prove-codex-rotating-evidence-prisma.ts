import { readFileSync } from "node:fs";
import { createPrismaClient } from "../packages/platform/db/src/index";

const databaseUrl = process.env.REVIEW_ROUTER_PRISMA_EVIDENCE_DATABASE_URL_FILE
  ? readFileSync(
      process.env.REVIEW_ROUTER_PRISMA_EVIDENCE_DATABASE_URL_FILE,
      "utf8",
    ).trim()
  : process.env.REVIEW_ROUTER_PRISMA_EVIDENCE_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("REVIEW_ROUTER_PRISMA_EVIDENCE_DATABASE_URL is required");
}

const identitiesSource = process.env.REVIEW_ROUTER_PRISMA_EVIDENCE_IDENTITIES;
if (!identitiesSource) {
  throw new Error("REVIEW_ROUTER_PRISMA_EVIDENCE_IDENTITIES is required");
}
const identities = JSON.parse(identitiesSource) as Record<string, unknown>;
for (const key of [
  "claimId",
  "attemptId",
  "namespaceId",
  "providerId",
  "repositoryId",
  "workspaceId",
]) {
  if (typeof identities[key] !== "string" || identities[key].length === 0) {
    throw new Error(`invalid Prisma evidence identity: ${key}`);
  }
}
const exact = identities as Record<
  | "claimId"
  | "attemptId"
  | "namespaceId"
  | "providerId"
  | "repositoryId"
  | "workspaceId",
  string
>;

const prisma = createPrismaClient({ databaseUrl, poolMax: 1 });

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isExpectedRetentionError(
  error: unknown,
  expectedReasons: readonly string[],
): boolean {
  if (!record(error) || error.name !== "PrismaClientKnownRequestError") {
    return false;
  }
  const meta = error.meta;
  if (!record(meta)) return false;
  const adapter = meta.driverAdapterError;
  if (!record(adapter) || adapter.name !== "DriverAdapterError") return false;
  const cause = adapter.cause;
  if (!record(cause)) return false;

  if (error.code === "P2039") {
    return (
      cause.kind === "postgres" &&
      cause.originalCode === "P0001" &&
      cause.code === cause.originalCode &&
      cause.severity === "ERROR" &&
      typeof cause.originalMessage === "string" &&
      cause.message === cause.originalMessage &&
      expectedReasons.includes(cause.originalMessage)
    );
  }

  if (
    error.code !== "P2003" ||
    cause.kind !== "ForeignKeyConstraintViolation" ||
    cause.originalCode !== "23503" ||
    typeof cause.originalMessage !== "string"
  ) {
    return false;
  }
  const constraint =
    typeof cause.constraint === "string"
      ? cause.constraint
      : record(cause.constraint)
        ? cause.constraint.index
        : undefined;
  const message = cause.originalMessage.match(
    /^update or delete on table "[^"\r\n]+" violates foreign key constraint "([^"\r\n]+)" on table "[^"\r\n]+"$/u,
  );
  return (
    typeof constraint === "string" &&
    expectedReasons.includes(constraint) &&
    message?.[1] === constraint
  );
}

try {
  const destructiveCleanupAttempts = [
    {
      expectedReasons: ["codex_oauth_setup_attempt_delete_forbidden"],
      run: () =>
        prisma.codexOAuthSetupDispatchAttempt.delete({
          where: { id: exact.attemptId },
          select: { id: true },
        }),
    },
    {
      expectedReasons: ["codex_oauth_setup_claim_delete_forbidden"],
      run: () =>
        prisma.codexOAuthSetupPayloadClaim.delete({
          where: { id: exact.claimId },
          select: { id: true },
        }),
    },
    {
      expectedReasons: ["codex_oauth_secret_namespace_delete_forbidden"],
      run: () =>
        prisma.codexOAuthSecretNamespace.delete({
          where: { id: exact.namespaceId },
          select: { id: true },
        }),
    },
    {
      expectedReasons: [
        "codex_oauth_setup_manifest_delete_forbidden",
        "CodexOAuthSetupPayloadClaim_provider_fkey",
        "CodexOAuthSecretNamespace_provider_fkey",
      ],
      run: () =>
        prisma.codexOAuthProviderInstance.delete({
          where: { id: exact.providerId },
          select: { id: true },
        }),
    },
    {
      expectedReasons: [
        "codex_oauth_setup_manifest_delete_forbidden",
        "CodexOAuthSetupPayloadClaim_repository_fkey",
        "CodexOAuthSetupPayloadClaim_provider_fkey",
        "CodexOAuthSecretNamespace_provider_fkey",
      ],
      run: () =>
        prisma.repositoryConnection.delete({
          where: { id: exact.repositoryId },
          select: { id: true },
        }),
    },
    {
      expectedReasons: [
        "codex_oauth_setup_manifest_delete_forbidden",
        "CodexOAuthSetupPayloadClaim_workspace_fkey",
        "CodexOAuthSetupPayloadClaim_repository_fkey",
        "CodexOAuthSetupPayloadClaim_provider_fkey",
        "CodexOAuthSecretNamespace_provider_fkey",
      ],
      run: () =>
        prisma.workspace.delete({
          where: { id: exact.workspaceId },
          select: { id: true },
        }),
    },
  ];

  for (const attempt of destructiveCleanupAttempts) {
    let rejected = false;
    try {
      await attempt.run();
    } catch (error) {
      rejected = isExpectedRetentionError(error, attempt.expectedReasons);
      if (!rejected) {
        throw new Error(
          `Prisma cleanup failed for the wrong reason; expected one of ${attempt.expectedReasons.join(",")}`,
          { cause: error },
        );
      }
    }
    if (!rejected) {
      throw new Error("Prisma cleanup unexpectedly erased permanent evidence");
    }
  }

  const retained = await prisma.$queryRaw<
    Array<{
      claims: bigint;
      attempts: bigint;
      namespaces: bigint;
    }>
  >`
    SELECT
      (SELECT count(*) FROM "CodexOAuthSetupPayloadClaim" WHERE "id" = ${exact.claimId}) AS claims,
      (SELECT count(*) FROM "CodexOAuthSetupDispatchAttempt" WHERE "id" = ${exact.attemptId}) AS attempts,
      (SELECT count(*) FROM "CodexOAuthSecretNamespace" WHERE "id" = ${exact.namespaceId} AND "permanentlyRetired") AS namespaces
  `;
  const counts = retained[0];
  if (
    counts?.claims !== 1n ||
    counts.attempts !== 1n ||
    counts.namespaces !== 1n
  ) {
    throw new Error("Prisma cleanup changed permanent evidence row counts");
  }
} finally {
  await prisma.$disconnect();
}
