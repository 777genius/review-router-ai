export interface PostgresProcessResult {
  readonly status?: number | null | undefined;
  readonly signal?: string | null | undefined;
  readonly error?: unknown;
  readonly timedOut?: boolean | undefined;
  readonly stdout?: unknown;
  readonly stderr?: unknown;
  readonly postgresInputSource?: string | undefined;
  readonly prismaInvocation?: unknown;
}

export interface PostgresErrorExpectation {
  readonly sqlState: string;
  readonly routine: string;
  readonly message?: string | undefined;
  readonly constraint?: string | undefined;
  readonly schema?: string | undefined;
  readonly table?: string | undefined;
  readonly referencedTable?: string | undefined;
  readonly context?: unknown;
}

// These predicates validate untrusted process/driver evidence at runtime.
export declare function hasCanonicalPrismaPostgresErrorEvidence(
  error: unknown,
  expected: unknown,
  observations: unknown,
): boolean;

export declare function hasCanonicalPostgresErrorEvidence(
  result: unknown,
  expected: PostgresErrorExpectation,
): boolean;

export declare function hasCanonicalPrismaGenericAbortedTransactionError(
  result: unknown,
  migrationName: string,
): boolean;

export declare function hasCanonicalPrismaMigrationPostgresErrorEvidence(
  result: unknown,
  expected: unknown,
): boolean;

export declare function hasExactPostgresErrorEnvelope(
  stderr: unknown,
  expectedFailure: unknown,
  postgresInputSource?: string | undefined,
): boolean;

export declare function hasCanonicalPostgresSetLocalWarningPair(
  stderr: unknown,
): boolean;

export declare function hasCanonicalPostgresForeignKeyViolation(
  stderr: unknown,
  expectedIdentity: unknown,
): boolean;

export declare function hasCanonicalPostgresCheckViolation(
  stderr: unknown,
  expectedIdentity: unknown,
): boolean;

export declare function hasExpectedPostgresErrorEvidence(
  stderr: unknown,
  expectedFailure: unknown,
): boolean;

export declare function postgresProcessTimedOut(result: unknown): boolean;
export declare function isCanonicalSilentProcessSuccess(
  result: unknown,
): boolean;

export declare function isPostgresFailureWithOneOfExactMessages(
  result: unknown,
  expectedFailures: unknown,
): boolean;

export declare function isPostgresFailureWithExactMessage(
  result: unknown,
  expectedFailure: unknown,
): boolean;
