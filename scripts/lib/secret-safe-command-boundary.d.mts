import type { SpawnSyncOptions } from "node:child_process";

export type SecretSafeCommandEnvironment = Readonly<
  Record<string, string | undefined>
>;

export type SecretSafePostgresInput = SpawnSyncOptions["input"];

export type NormalizedSecretSafePostgresArguments = Readonly<{
  args: readonly string[];
  input: SecretSafePostgresInput;
}>;

export function normalizeSecretSafePostgresArguments(
  args: readonly unknown[],
  input?: SecretSafePostgresInput,
): NormalizedSecretSafePostgresArguments;

export type SecretSafePostgresSslMode =
  | "disable"
  | "allow"
  | "prefer"
  | "require"
  | "verify-ca"
  | "verify-full";

export type SecretSafePostgresEnvironment = Readonly<{
  PATH: string;
  LANG: "C.UTF-8";
  LC_ALL: "C.UTF-8";
  PGTZ: "UTC";
  PGPASSFILE: string;
  PGSSLMODE: SecretSafePostgresSslMode;
  PGCHANNELBINDING: "disable";
  LD_LIBRARY_PATH?: string;
  PGHOSTADDR?: string;
  PGAPPNAME?: string;
  PGCONNECT_TIMEOUT?: string;
}>;

export interface SecretSafePostgresConnectionOptions {
  readonly databaseUrl: string | URL;
  readonly args?: readonly unknown[] | undefined;
  readonly input?: SecretSafePostgresInput;
  readonly environment?: SecretSafeCommandEnvironment | undefined;
}

export interface SecretSafePostgresInvocationOptions
  extends SecretSafePostgresConnectionOptions {
  readonly pgHostAddress?: string | undefined;
}

export type SecretSafePostgresInvocation = Readonly<{
  args: readonly string[];
  environment: SecretSafePostgresEnvironment;
  input: SecretSafePostgresInput;
  cleanup: () => void;
}>;

export function createSecretSafePostgresInvocation(
  options: SecretSafePostgresInvocationOptions,
): SecretSafePostgresInvocation;

export interface SecretSafePostgresCommandOptions
  extends SecretSafePostgresConnectionOptions {
  readonly binary?: string | undefined;
  readonly kind?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxBuffer?: number | undefined;
  readonly expectFailureContaining?: string | undefined;
}

export type SecretSafePostgresCommandSuccess = Readonly<{
  stdout: string;
}>;

export type SecretSafePostgresExpectedFailure = Readonly<{
  expectedFailure: true;
}>;

export function runSecretSafePostgresCommand(
  options: SecretSafePostgresCommandOptions & {
    readonly expectFailureContaining: string;
  },
): SecretSafePostgresExpectedFailure;

export function runSecretSafePostgresCommand(
  options: SecretSafePostgresCommandOptions & {
    readonly expectFailureContaining?: undefined;
  },
): SecretSafePostgresCommandSuccess;

export function runSecretSafePostgresCommand(
  options: SecretSafePostgresCommandOptions,
): SecretSafePostgresCommandSuccess | SecretSafePostgresExpectedFailure;

export type SecretSafeDatabaseCredentialEnvironment = Readonly<{
  PATH: string;
  LANG: "C.UTF-8";
  LC_ALL: "C.UTF-8";
  REVIEW_ROUTER_DATABASE_URL_FILE: string;
}>;

export type SecretSafeDatabaseCredentialBoundary = Readonly<{
  environment: SecretSafeDatabaseCredentialEnvironment;
  cleanup: () => void;
}>;

export function createDatabaseCredentialBoundary(
  databaseUrl: string | URL,
  environment?: SecretSafeCommandEnvironment,
): SecretSafeDatabaseCredentialBoundary;
