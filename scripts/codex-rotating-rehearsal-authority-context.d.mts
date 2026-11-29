export declare const rehearsalSchemaOwnerIdentity: Readonly<{
  roleName: "reviewrouter_release_schema_owner";
  login: false;
}>;

export interface RehearsalRuntimeClients {
  readonly api: URL;
  readonly web: URL;
  readonly worker: URL;
  readonly custody: URL;
  readonly effectAuthority: URL;
}

export interface RehearsalAuthorityContext {
  readonly providerAdmin: URL;
  readonly bootstrap: URL;
  readonly permitInstaller: URL;
  readonly releaseMigration: URL;
  readonly runtime: RehearsalRuntimeClients;
  readonly schemaOwner: typeof rehearsalSchemaOwnerIdentity;
}

// Every client is checked with instanceof URL before a context is returned.
export declare function createRehearsalAuthorityContext(input: {
  readonly providerAdmin: unknown;
  readonly bootstrap: unknown;
  readonly permitInstaller: unknown;
  readonly releaseMigration: unknown;
  readonly runtime?:
    | Readonly<Partial<Record<keyof RehearsalRuntimeClients, unknown>>>
    | null
    | undefined;
}): RehearsalAuthorityContext;
