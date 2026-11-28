import type { PostgresProcessResult } from "./lib/postgres-error-evidence.mjs";

export interface PrismaLockTimeoutHistoryEvidence {
  readonly currentFailed?: number | null | undefined;
  readonly total?: number | null | undefined;
  readonly zeroStep?: number | null | undefined;
  readonly lockTimeoutLog?: number | null | undefined;
  readonly abortedTransactionLog?: number | null | undefined;
  readonly emptyLog?: number | null | undefined;
  readonly exactFailureLog?: number | null | undefined;
}

export interface PrismaLockTimeoutFailureInput {
  readonly result?: PostgresProcessResult | undefined;
  readonly output: string;
  readonly migrationName: string;
  readonly historyEvidence?:
    | PrismaLockTimeoutHistoryEvidence
    | null
    | undefined;
  readonly directLockTimeoutProof?:
    | Readonly<{ migrationName: string; observed: boolean }>
    | null
    | undefined;
}

export interface PrismaLockTimeoutFailureMarkers {
  readonly exactLockTimeoutEnvelope: boolean;
  readonly exactAbortedTransactionEnvelope: boolean;
  readonly genericAbortedTransactionEnvelope: boolean;
  readonly prismaMigrationFailure: boolean;
  readonly prismaFailureCodePresent: boolean;
  readonly migrationNameFieldPresent: boolean;
  readonly migrationNamed: boolean;
  readonly currentFailedRows: number | null;
  readonly totalRows: number | null;
  readonly zeroStepRows: number | null;
  readonly lockTimeoutLogRows: number | null;
  readonly abortedTransactionLogRows: number | null;
  readonly emptyLogRows: number | null;
  readonly exactFailureLogRows: number | null;
  readonly contradictoryFailure: boolean;
  readonly directLockTimeoutProof: boolean;
  readonly exactCurrentFailure: boolean;
}

export declare function isExpectedPrismaLockTimeoutFailure(
  input: PrismaLockTimeoutFailureInput,
): boolean;

export declare function hasExactPostgresAbortedTransactionEnvelope(
  output: string,
  postgresInputSource?: string | undefined,
): boolean;

export declare function hasExactPostgresLockTimeoutEnvelope(
  output: string,
  postgresInputSource?: string | undefined,
): boolean;

export declare function prismaLockTimeoutFailureMarkers(
  input: PrismaLockTimeoutFailureInput,
): PrismaLockTimeoutFailureMarkers;
