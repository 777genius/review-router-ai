import type { Buffer } from "node:buffer";
import type { SpawnSyncOptions } from "node:child_process";
import type { Client, ClientConfig } from "pg";
import type {
  RenderApiAdapter,
  RenderFetch,
} from "../../packages/features/release-rollout/src/adapters/render-api.ts";

export type Historical89Digest = `sha256:${string}`;

/** Stored JSON remains unknown until the caller validates its own record. */
export type Historical89Journal = Readonly<{
  root: string;
  bytes(key: string): Buffer | undefined;
  putBytes(
    key: string,
    value: string | ArrayBufferLike | ArrayLike<number>,
  ): Historical89Digest;
  get(key: string): unknown;
  put(key: string, value: unknown): Historical89Digest;
  once(key: string, factory: () => unknown): unknown;
  keys(prefix: string): string[];
}>;

export type Historical89RetainedBackup = Readonly<{
  format: "postgresql-custom-gpg";
  bytes: number;
  sha256: Historical89Digest;
  capturedAt: string;
}>;

/** The capture consumes only these fields from each synchronous child result. */
export type Historical89BackupProcessResult = Readonly<{
  status: number | null;
  error?: unknown;
  stdout?: string | Buffer | null | undefined;
}>;

export type Historical89BackupExecute = (
  command: string,
  args: readonly string[],
  options: SpawnSyncOptions,
) => Historical89BackupProcessResult | null | undefined;

export type Historical89QueryResult = Readonly<{
  rows?: readonly Readonly<Record<string, unknown>>[] | undefined;
}>;

export type Historical89QueryResponse =
  | Historical89QueryResult
  | readonly Historical89QueryResult[];

/** Only the promise-based SQL calls used by this coordinator are required. */
export type Historical89QueryClient = Readonly<{
  query(
    input: string | Readonly<{ text: string; values: unknown[] }>,
  ): Promise<Historical89QueryResponse>;
}>;

export type Historical89Backend = Readonly<{
  systemIdentifier: string;
  databaseOid: string;
  databaseName: string;
  pid: number;
  backendStart: string;
}>;

export function createHistorical89Journal(
  directory: string,
): Historical89Journal;

export function captureHistorical89RetainedBackup(input: {
  databaseUrl: string | URL;
  journal: Pick<Historical89Journal, "root" | "put">;
  operationId: string;
  retentionKey: string;
  execute?: Historical89BackupExecute | undefined;
}): Promise<Historical89RetainedBackup>;

/** Checks ciphertext identity and returns the same metadata value, or throws. */
export function verifyHistorical89RetainedBackup<T>(
  journal: Pick<Historical89Journal, "root" | "get">,
  metadata: T,
): Promise<T>;

/** Exactly one non-null object-valued JSON projection is required. */
export function historical89JsonResult(
  response: Historical89QueryResponse,
): object;

export function readHistorical89Json(
  client: Historical89QueryClient,
  sql: string,
): Promise<object>;

export const historical89BackendSql: string;

export function historical89BackendState(
  client: Historical89QueryClient,
  expected: Historical89Backend,
): Promise<"unknown" | "terminated" | "alive">;

/** A replay reads stored JSON; it does not infer a type from a new callback. */
export function submitHistorical89Transition(input: {
  client: Historical89QueryClient;
  journal: Pick<Historical89Journal, "get" | "put" | "keys">;
  key: string;
  request: unknown;
  execute(control: Readonly<{ rollbackConfirmed(): void }>): unknown;
}): Promise<unknown>;

export function createHistorical89Render(input: {
  token: string;
  journal: Pick<Historical89Journal, "put">;
  serviceIds: readonly string[];
  fetchImpl?: RenderFetch | undefined;
}): RenderApiAdapter;

export function connectHistorical89Reader(
  configuration?: ClientConfig | string | undefined,
): Promise<Client>;

/** The existing custody renderers validate identity and binding at runtime. */
export function provisionHistorical89Reader(
  client: Historical89QueryClient,
  identity: unknown,
  binding: unknown,
  password: unknown,
): Promise<void>;

export function assertHistorical89ExecutingSource(
  request: Readonly<{ sourceCommit: string; artifactPath: string }>,
  identity: Readonly<{
    sourceTree: string;
    authorizedBinaryArtifactDigest: string;
  }>,
): Historical89Digest;
