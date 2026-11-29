import type { PostgresProcessResult } from "./lib/postgres-error-evidence.mjs";

export { hasExactPostgresErrorEnvelope } from "./lib/postgres-error-evidence.mjs";

export interface RehearsalProcessDiagnostic {
  readonly version: 1;
  readonly code: "private_pg17_rehearsal_command_failed";
  readonly phase: "rehearsal";
  readonly exit: Readonly<{ code: number | null; signal: string | null }>;
  readonly metadata: Readonly<{ timedOut?: true }>;
  readonly operatorHint: string;
}

export declare function rehearsalProcessTimedOut(
  result: PostgresProcessResult,
): boolean;

export declare function rehearsalProcessDiagnostic(
  result: PostgresProcessResult,
): RehearsalProcessDiagnostic;

export declare function psqlResultDiagnostic(
  result: PostgresProcessResult,
): string;

export declare function assertPsqlFailedWithExactMessage(
  result: PostgresProcessResult,
  expectedFailure: unknown,
  message: string,
): void;

export declare function assertPsqlFailedWithOneOfExactMessages(
  result: PostgresProcessResult,
  expectedFailures: readonly unknown[],
  message: string,
): void;
