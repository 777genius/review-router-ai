export type SanitizedDiagnosticCode =
  | "provider_http_request_failed"
  | "provider_http_response_rejected"
  | "provider_http_response_invalid"
  | "release_rollout_process_boundary_rejected"
  | "release_rollout_process_failed"
  | "release_migration_step_failed"
  | "release_authority_migration_process_failed"
  | "private_pg17_rehearsal_command_failed";

export type SanitizedDiagnosticPhase =
  | "provider_request"
  | "provider_response"
  | "process_boundary"
  | "process_execute"
  | "process_hash"
  | "process_denial_probe"
  | "release_migration"
  | "authority_migration"
  | "rehearsal"
  | "rehearsal_cleanup";

export type SanitizedDiagnosticSignal =
  | "SIGABRT"
  | "SIGALRM"
  | "SIGBUS"
  | "SIGFPE"
  | "SIGHUP"
  | "SIGILL"
  | "SIGINT"
  | "SIGKILL"
  | "SIGPIPE"
  | "SIGQUIT"
  | "SIGSEGV"
  | "SIGTERM"
  | "SIGTRAP";

export type SanitizedDiagnosticOperatorHint =
  | "Check provider reachability and retry only when the operation is safe."
  | "Check provider status and authorization configuration."
  | "Check the provider contract and service version."
  | "Remove credentials from argv and use the approved credential file boundary."
  | "Inspect the named rollout phase and rerun after correcting the local dependency."
  | "Inspect the release migration phase using secret-free provider logs."
  | "Inspect the authority migration phase using secret-free database logs."
  | "Inspect the disposable rehearsal phase and local container state.";

/** Runtime normalizes scalar values and omits every unrecognized input field. */
export interface SanitizedDiagnosticInput {
  readonly code: SanitizedDiagnosticCode;
  readonly phase: SanitizedDiagnosticPhase;
  readonly httpStatus?: unknown;
  readonly attempt?: unknown;
  readonly maxAttempts?: unknown;
  readonly timedOut?: unknown;
  readonly ambiguousWrite?: unknown;
  readonly exitCode?: unknown;
  readonly signal?: unknown;
  readonly [field: string]: unknown;
}

export type SanitizedDiagnosticMetadata = Readonly<{
  httpStatus?: number;
  attempt?: number;
  maxAttempts?: number;
  timedOut?: true;
  ambiguousWrite?: true;
}>;

export type SanitizedDiagnostic = Readonly<{
  version: 1;
  code: SanitizedDiagnosticCode;
  phase: SanitizedDiagnosticPhase;
  exit: Readonly<{
    code: number | null;
    signal: SanitizedDiagnosticSignal | null;
  }>;
  metadata: SanitizedDiagnosticMetadata;
  operatorHint: SanitizedDiagnosticOperatorHint;
}>;

export function createSanitizedDiagnostic(
  input: SanitizedDiagnosticInput,
): SanitizedDiagnostic;

export class SanitizedDiagnosticError extends Error {
  constructor(diagnostic: SanitizedDiagnostic);
  code: SanitizedDiagnosticCode;
  diagnostic: SanitizedDiagnostic;
  toJSON(): SanitizedDiagnostic;
}

export function sanitizedDiagnosticError(
  input: SanitizedDiagnosticInput,
): SanitizedDiagnosticError;

export function isSanitizedDiagnosticError(
  value: unknown,
): value is SanitizedDiagnosticError;
