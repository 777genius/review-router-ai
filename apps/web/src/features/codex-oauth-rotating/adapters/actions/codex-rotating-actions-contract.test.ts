import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("dashboard rotating namespace activation contract", () => {
  it("detects rotating providers with the canonical persisted auth mode", () => {
    const source = readFileSync(
      new URL(
        "../server/codex-rotating-workflow-activation.ts",
        import.meta.url,
      ),
      "utf8",
    );

    expect(source).toContain("authMode: codexRotatingAuthMode");
    expect(source).not.toContain('authMode: "codex-oauth-rotating"');
  });

  it("uses the witness-bound namespace inspector without a latest-claim fallback", () => {
    const source = readFileSync(
      new URL(
        "../server/codex-rotating-workflow-activation.ts",
        import.meta.url,
      ),
      "utf8",
    );
    const activation = sliceBetween(
      source,
      "export async function activateConfirmedCodexNamespaceAfterWorkflowMerge",
      "function readGitHubRepositoryIdentity",
    );

    expect(activation).toContain("inspectCodexRotatingWorkflowNamespace");
    expect(activation).toContain('inspection.source === "active"');
    expect(activation).not.toContain("codexOAuthSetupPayloadClaim.findFirst");
    expect(activation).not.toContain("if (!claim) return");
  });

  it("uses configured B only for a candidate and keeps an active namespace on verified A", () => {
    const helper = declarationSource(
      readDashboardActions(),
      "async function resolveCodexRotatingProvisioningActionRef",
    );

    expect(helper).toContain(
      'input.inspection.source === "confirmed_setup_candidate"',
    );
    const candidate = sliceBetween(
      helper,
      'if (input.inspection.source === "confirmed_setup_candidate")',
      "// An active namespace",
    );
    expect(candidate).toContain("readCodexRuntimeMigrationCandidateActionRef");
    expect(candidate).toContain(
      "namespaceId: input.inspection.namespace.namespaceId",
    );
    expect(candidate).toContain(
      "trustedActionRefs: resolveReviewRouterCodexRotatingTrustedActionRefs()",
    );
    expect(candidate).toContain(
      "?? resolveReviewRouterCodexRotatingActionRef()",
    );
    expect(helper).toContain("assertTrustedCanonicalVersionedWorkflow");
    expect(helper).toContain(
      "isVersionedSecretNamespaceCodexWorkflowSchemaVersion",
    );
    expect(helper).toContain(
      "expectedWorkflowSchemaVersion: expectedSource.workflowSchemaVersion",
    );
    expect(helper).toContain("workflowSchemaVersion: true");
    expect(helper).toContain("expectedSource.workflowSchemaVersion === null");
    expect(helper).not.toContain(
      "expectedWorkflowSchemaVersion: metadata.workflowSchemaVersion",
    );
    expect(helper).toContain(
      "expectedSecretNamespace: input.inspection.namespace",
    );
    expect(helper).toContain("codexOAuthSecretNamespace.findUnique");
    expect(helper).toContain("ref: expectedSource.workflowSourceCommitSha");
    expect(helper).toContain("assertActiveVersionedSecretWorkflowAttestation");
    expect(helper).toContain("return metadata.actionRef");
    expect(
      helper.indexOf("assertActiveVersionedSecretWorkflowAttestation"),
    ).toBeLessThan(helper.indexOf("return metadata.actionRef"));
    expect(helper).not.toContain("resolveReviewRouterActionRef");
  });

  it("allows only the exact standard-to-isolated one-time workflow transition", () => {
    const helper = declarationSource(
      readDashboardActions(),
      "async function resolveCodexRotatingProvisioningActionRef",
    );

    expect(helper).toContain(
      "selectedWorkflowPath === isolatedQualityWorkflowPath",
    );
    expect(helper).toContain(
      "expectedSource?.workflowPath === defaultCodexRotatingWorkflowPath",
    );
    expect(helper).toContain("!isolatedWorkflowMigration");
    expect(helper).toContain(
      "expectedSource.workflowPath === defaultCodexRotatingWorkflowPath",
    );
    expect(helper).toContain("codexWorkflowPathForRepository");
  });

  it("selects the isolated workflow only for a rotating setup attempt", () => {
    const confirmation = declarationSource(
      readDashboardActions(),
      "async function confirmSetupPullRequestMergedMutation",
    );

    const scope = declarationSource(
      readDashboardActions(),
      "async function loadConfirmedSetupScope",
    );
    const verification = declarationSource(
      readDashboardActions(),
      "async function verifyInstalledSetupWorkflow",
    );
    expect(confirmation).toContain("await loadConfirmedSetupScope(");
    expect(confirmation).toContain("await verifyInstalledSetupWorkflow(scope)");
    expect(scope).toContain("workflowPath: true");
    expect(verification).toContain(
      '!setupProvisioning?.workflowPath && transport === "rotating"',
    );
    expect(verification).toContain(
      "setupProvisioning?.workflowPath === isolatedQualityWorkflowPath",
    );
    expect(verification).toContain(": defaultCodexRotatingWorkflowPath");
  });

  it("exhaustively routes production writer callsites through the application policy", () => {
    const dashboard = readDashboardActions();
    const activation = readFileSync(
      new URL(
        "../server/codex-rotating-workflow-activation.ts",
        import.meta.url,
      ),
      "utf8",
    );
    const cli = readFileSync(
      new URL(
        "../inbound-http/cli-workflow-activate-route.ts",
        import.meta.url,
      ),
      "utf8",
    );
    // The served CLI route binds POST to exactly this handler, which the
    // feature's server surface re-exports from the handler module.
    const cliRoute = readFileSync(
      new URL(
        "../../../../../app/api/codex-rotating/cli/workflow-activate/route.ts",
        import.meta.url,
      ),
      "utf8",
    );
    expect(cliRoute).toMatch(
      /^import \{ handleCliWorkflowActivatePost \} from "[./]+\/src\/features\/codex-oauth-rotating\/server";$/mu,
    );
    const serverSurface = readFileSync(
      new URL("../../server.ts", import.meta.url),
      "utf8",
    );
    expect(serverSurface).toMatch(
      /^export \{[^}]*\bhandleCliWorkflowActivatePost\b[^}]*\} from "\.\/adapters\/inbound-http\/cli-workflow-activate-route";$/mu,
    );
    expect(cliRoute).toMatch(
      /^export const POST = handleCliWorkflowActivatePost;$/mu,
    );
    const policy = readFileSync(
      new URL(
        "../server/codex-rotating-writer-schema-policy.ts",
        import.meta.url,
      ),
      "utf8",
    );

    const writerCallsites = [
      {
        name: "hosted-to-repository dashboard provisioning",
        source: dashboard,
        start: "async function provisionPendingRepositoryOwnedWorkflow",
        markers: [
          "selectCodexRotatingWriterSchemaVersion",
          "codexRotatingWorkflowSchemaVersion: writerSchemaVersion",
        ],
      },
      {
        name: "dashboard setup readiness and provisioning",
        source: dashboard,
        start: "async function createSetupPullRequestMutation",
        markers: [
          "selectCodexRotatingWriterSchemaVersion",
          "isWorkflowSetupAlreadyCurrent(",
          "provisionRepositoryReviewRouterWorkflow(",
        ],
      },
      {
        name: "dashboard merge readiness and activation",
        source: dashboard,
        start: "async function confirmSetupPullRequestMergedMutation",
        markers: [
          "await loadConfirmedSetupScope(",
          "await verifyInstalledSetupWorkflow(scope)",
          "writerSchemaPolicy",
          "activateConfirmedCodexNamespaceAfterWorkflowMerge",
        ],
      },
      {
        name: "dashboard merge readiness verification",
        source: dashboard,
        start: "async function verifyInstalledSetupWorkflow",
        markers: [
          "selectCodexRotatingWriterSchemaVersion",
          "policy: writerSchemaPolicy",
          "isWorkflowSetupAlreadyCurrent(",
        ],
      },
      {
        name: "dashboard provider activation",
        source: dashboard,
        start: "async function confirmProviderSecretSetupMutation",
        markers: [
          "writerSchemaPolicy",
          "activateConfirmedCodexNamespaceAfterWorkflowMerge",
        ],
      },
      {
        name: "CLI activation",
        source: cli,
        start: "export async function handleCliWorkflowActivatePost",
        end: "function readBearerToken",
        markers: [
          "writerSchemaPolicy: createCodexRotatingWriterSchemaPolicy()",
          "activateConfirmedCodexNamespaceAfterWorkflowMerge",
        ],
      },
    ] as const;

    for (const callsite of writerCallsites) {
      const callsiteSource =
        "end" in callsite
          ? sliceBetween(callsite.source, callsite.start, callsite.end)
          : declarationSource(callsite.source, callsite.start);
      for (const marker of callsite.markers) {
        expect(callsiteSource, callsite.name).toContain(marker);
      }
    }

    expect(activation).toContain(
      "input.writerSchemaPolicy.selectWriterSchemaVersion",
    );
    expect(policy).toContain("existingWorkflowSchemaVersion");
    expect(policy).toContain("runtimeReleaseCommitSha");
    expect(policy).not.toContain("1fb0e2ee21fcb03550211eea83677872fab82b5b");
    for (const source of [dashboard, activation, cli]) {
      expect(source).not.toContain("VersionedSecretNamespaceV5");
    }
    expect(count(dashboard, "provisionRepositoryReviewRouterWorkflow(")).toBe(
      2,
    );
    expect(count(dashboard, "isWorkflowSetupAlreadyCurrent(")).toBe(2);
    expect(
      count(dashboard, "activateConfirmedCodexNamespaceAfterWorkflowMerge({"),
    ).toBe(2);
    expect(
      count(cli, "activateConfirmedCodexNamespaceAfterWorkflowMerge({"),
    ).toBe(1);
  });
});

function count(source: string, value: string): number {
  return source.split(value).length - 1;
}

function sliceBetween(source: string, startAnchor: string, endAnchor: string) {
  const start = source.indexOf(startAnchor);
  const end = source.indexOf(endAnchor, start + startAnchor.length);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

/**
 * The dashboard server action modules and their shared setup helpers, so the
 * callsite counts stay exhaustive over every dashboard action.
 */
function readDashboardActions(): string {
  const features = new URL("../../../", import.meta.url);
  const modules = readdirSync(features, { recursive: true, encoding: "utf8" })
    .map((path) => path.replaceAll("\\", "/"))
    .filter(
      (path) =>
        /(?:^|\/)adapters\/actions\/[^/]+\.ts$/u.test(path) &&
        !/\.test(?:-support)?\.ts$/u.test(path),
    )
    .sort();
  expect(modules.length).toBeGreaterThan(0);
  return [
    "codex-oauth-rotating/adapters/server/dashboard-setup-provisioning.ts",
    ...modules,
  ]
    .map((path) => readFileSync(new URL(path, features), "utf8"))
    .join("\n");
}

/** One top-level declaration, from its anchor to the next top-level statement. */
function declarationSource(source: string, anchor: string): string {
  const start = source.indexOf(anchor);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(source.indexOf(anchor, start + anchor.length)).toBe(-1);
  const next = source
    .slice(start + anchor.length)
    .search(
      /\n(?:export |async function |function |type |const |let |class |interface |\/\/|\/\*)/u,
    );
  return next < 0
    ? source.slice(start)
    : source.slice(start, start + anchor.length + next);
}
