export interface CodexRotatingCatalogColumn {
  readonly table: string;
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly defaultExpression: string | null;
}

export interface CodexRotatingNamedDefinitionDigest {
  readonly name: string;
  readonly definitionSha256: string;
}

export interface CodexRotatingForeignKey {
  readonly name: string;
  readonly table: string;
  readonly definition: string;
}

export declare const codexRotatingOwnedTables: readonly string[];
export declare const codexRotatingCatalogTables: readonly string[];
export declare const codexRotatingProviderRuntimeUpdateColumns: readonly string[];
export declare const codexRotatingOwnedColumns: readonly CodexRotatingCatalogColumn[];
export declare const codexRotatingCatalogColumns: readonly CodexRotatingCatalogColumn[];
export declare const codexRotatingCatalogColumnKeys: readonly string[];
export declare const codexRotatingCatalogCheckNames: readonly string[];
export declare const codexRotatingCheckDefinitions: readonly (CodexRotatingNamedDefinitionDigest & {
  readonly validated: boolean;
})[];
export declare const codexRotatingPartialIndexPredicates: readonly {
  readonly name: string;
  readonly predicateSha256: string;
}[];
export declare const codexRotatingIndexDefinitions: readonly CodexRotatingNamedDefinitionDigest[];
export declare const codexRotatingDatabaseRoles: Readonly<{
  schemaOwner: "reviewrouter_release_schema_owner";
  releaseMigration: "reviewrouter_release_migration";
  effectAuthority: "reviewrouter_codex_effect_authority";
  runtime: readonly [
    "reviewrouter_api",
    "reviewrouter_web",
    "reviewrouter_worker",
  ];
}>;
export declare const codexRotatingCatalogIndexNames: readonly string[];
export declare const codexRotatingLegacyForeignKeys: readonly CodexRotatingForeignKey[];
export declare const codexRotatingRecoveryLedgerForeignKeys: readonly CodexRotatingForeignKey[];
export declare const codexRotatingRecoveryLedgerForeignKeyNames: readonly string[];
export declare const codexRotatingCatalogForeignKeys: readonly CodexRotatingForeignKey[];
export declare const codexRotatingPrismaModeledRecoveryLedgerForeignKeys: readonly CodexRotatingForeignKey[];
export declare const codexRotatingCatalogForeignKeyNames: readonly string[];
export declare const codexRotatingPrimaryKeys: readonly (CodexRotatingForeignKey & {
  readonly validated: true;
})[];
export declare const codexRotatingFunctionBodyDigests: readonly {
  readonly name: string;
  readonly bodySha256: string;
}[];
export declare const codexRotatingFunctions: readonly string[];
export declare const codexRotatingFunctionIdentityArguments: Readonly<
  Partial<Record<string, string>>
>;
export declare const codexRotatingTriggers: readonly string[];
export declare const codexRotatingPostAclWorkerInsertGuard: Readonly<{
  trigger: "RepositoryConnection_worker_insert_scope_guard";
  function: "reviewrouter_worker_repository_insert_guard";
  owner: "reviewrouter";
  bodySha256: string;
}>;
export declare const codexRotatingPublicExecuteDeniedFunctions: readonly string[];

export declare function catalogColumnKey(
  column: Pick<CodexRotatingCatalogColumn, "table" | "name">,
): string;
