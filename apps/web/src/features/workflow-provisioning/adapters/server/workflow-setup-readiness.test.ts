import { describe, expect, it, vi } from "vitest";
import { qualifiedGatewayInteractionRuntimeSha } from "@reviewrouter/platform-config";
import { conversationCapabilityFixture } from "../../../../../../../packages/platform/config/src/tests/conversation-qualification-fixture.js";
import {
  OctokitRepositoryWorkflowProbe,
  type RepositoryWorkflowCheck,
  type RepositoryWorkflowProbeInput,
  type RepositoryWorkflowProbePort,
} from "@reviewrouter/features-repo-health";
import {
  CodexRotatingReviewActionV2Mode,
  CodexRotatingT0WorkflowSchemaVersion,
  createVersionedProviderSecretNamespace,
  defaultCodexRotatingWorkflowPath,
  defaultInteractionWorkflowPath,
  defaultWorkflowPath,
  isolatedQualityWorkflowPath,
  renderCanonicalIsolatedQualityWorkflow,
  renderCanonicalCodexRotatingInteractionWorkflowV2,
  renderCanonicalCodexRotatingInteractionWorkflowV3,
  renderCodexRotatingInteractionWorkflow,
  renderCodexRotatingAdvisoryWorkflow,
  renderAccountGatewayWorkflow,
  renderAccountGatewayInteractionWorkflow,
  renderProviderApiWorkflow,
  renderClaudeSubscriptionWorkflow,
} from "@reviewrouter/features-workflow-provisioning";
import { isWorkflowSetupAlreadyCurrent } from "./workflow-setup-readiness";

class CapturingWorkflowProbe implements RepositoryWorkflowProbePort {
  public input: RepositoryWorkflowProbeInput | null = null;
  public readonly inputs: RepositoryWorkflowProbeInput[] = [];

  constructor(private readonly check: RepositoryWorkflowCheck) {}

  async probeWorkflow(
    input: RepositoryWorkflowProbeInput,
  ): Promise<RepositoryWorkflowCheck> {
    this.input ??= input;
    this.inputs.push(input);
    return this.check;
  }
}

const readinessInput = {
  githubInstallationId: "123",
  githubRepositoryId: "123456",
  repositoryFullName: "777genius/example",
  owner: "777genius",
  name: "example",
  defaultBranch: "main",
  actionRef: "777genius/review-router@main",
};

const versionedActionRef =
  "777genius/review-router@0123456789abcdef0123456789abcdef01234567";
const versionedProviderInstanceId = "codex-rotating:123456";

it.each(["current", "missing", "renamed", "extra"])(
  "checks the exact expected MCP secret mapping for Gateway readiness: %s",
  async (scenario) => {
    const expected = { DOCS_KEY: "ORG_DOCS_TOKEN" };
    let actual: Record<string, string> | undefined = expected;
    if (scenario === "missing") actual = undefined;
    if (scenario === "renamed") actual = { DOCS_KEY: "OTHER_DOCS_TOKEN" };
    if (scenario === "extra") actual = { ...expected, EXTRA: "OTHER_TOKEN" };
    const source = renderAccountGatewayWorkflow({
      actionRef: versionedActionRef,
      apiUrl: "https://app.reviewrouter.dev",
      githubRepositoryId: readinessInput.githubRepositoryId,
      ...(actual ? { mcpSecrets: actual } : {}),
    }).content;
    const current = await isWorkflowSetupAlreadyCurrent(
      {
        ...readinessInput,
        actionRef: versionedActionRef,
        codexSessionMode: "account-gateway",
        mcpSecrets: expected,
      },
      {
        resolvePublicApiUrl: () => "https://app.reviewrouter.dev",
        workflowProbe: new OctokitRepositoryWorkflowProbe({
          createRequester: async () => ({
            request: async (_route, parameters) => {
              if (
                parameters?.path !== ".github/workflows/reviewrouter-review.yml"
              )
                throw Object.assign(new Error("missing"), { status: 404 });
              return {
                data: {
                  type: "file",
                  encoding: "base64",
                  content: Buffer.from(source).toString("base64"),
                },
              };
            },
          }),
        }),
      },
    );
    expect(current).toBe(scenario === "current");
  },
);

it.each([
  "current",
  "wrong-mode",
  "missing-mode",
  "static",
  "extra-secret",
  "wrong-schema",
  "wrong-identity",
  "old-ref",
  "namespace",
])("checks actual gateway caller bytes for %s readiness", async (scenario) => {
  let workflow = renderAccountGatewayWorkflow({
    actionRef: versionedActionRef,
    apiUrl: "https://app.reviewrouter.dev",
    githubRepositoryId: readinessInput.githubRepositoryId,
  }).content;
  if (scenario === "wrong-mode")
    workflow = workflow.replace(
      "reviewrouter-runtime.yml",
      "other-runtime.yml",
    );
  if (scenario === "missing-mode")
    workflow = workflow.replace(/^.*review_request_id:.*\n/m, "");
  if (scenario === "static")
    workflow = workflow.replace(
      "    with:",
      "    env: { STATIC: '1' }\n    with:",
    );
  if (scenario === "extra-secret") workflow += "    secrets: inherit\n";
  if (scenario === "wrong-schema")
    workflow = workflow.replace("@workflow-v1", "@workflow-v2");
  if (scenario === "wrong-identity")
    workflow += "      repository_id: 999999\n";
  if (scenario === "old-ref")
    workflow = workflow.replace("@workflow-v1", "@v1");
  if (scenario === "namespace")
    workflow = workflow.replace(
      "name: ReviewRouter",
      "name: ReviewRouter [namespace-v4]",
    );
  const paths: string[] = [];
  const current = await isWorkflowSetupAlreadyCurrent(
    {
      ...readinessInput,
      actionRef: versionedActionRef,
      codexSessionMode: "account-gateway",
    },
    {
      resolvePublicApiUrl: () => "https://app.reviewrouter.dev",
      workflowProbe: new OctokitRepositoryWorkflowProbe({
        createRequester: async () => ({
          request: async (_route, parameters) => {
            paths.push(String(parameters?.path));
            if (
              parameters?.path !== ".github/workflows/reviewrouter-review.yml"
            ) {
              throw Object.assign(new Error("not found"), { status: 404 });
            }
            return {
              data: {
                type: "file",
                encoding: "base64",
                content: Buffer.from(workflow).toString("base64"),
              },
            };
          },
        }),
      }),
    },
  );
  expect(current).toBe(scenario === "current");
  expect(paths).toEqual(
    scenario === "current"
      ? [
          ".github/workflows/reviewrouter-review.yml",
          defaultWorkflowPath,
          defaultCodexRotatingWorkflowPath,
          defaultInteractionWorkflowPath,
        ]
      : [".github/workflows/reviewrouter-review.yml"],
  );
});
it.each([
  defaultWorkflowPath,
  defaultCodexRotatingWorkflowPath,
  defaultInteractionWorkflowPath,
])(
  "requires the obsolete %s caller to be absent on the default branch",
  async (competingPath) => {
    const current = await isWorkflowSetupAlreadyCurrent(
      {
        ...readinessInput,
        actionRef: versionedActionRef,
        codexSessionMode: "account-gateway",
      },
      {
        resolvePublicApiUrl: () => "https://app.reviewrouter.dev",
        workflowProbe: {
          probeWorkflow: async (input) => ({
            status:
              input.workflowPath === competingPath ||
              input.workflowPath === ".github/workflows/reviewrouter-review.yml"
                ? "present"
                : "missing",
            expectedActionRefFound: true,
            expectedContentMarkersFound: true,
          }),
        },
      },
    );
    expect(current).toBe(false);
  },
);
it("keeps 1000 installed callers current across compatible producer and profile updates", async () => {
  vi.stubEnv("REVIEW_ROUTER_AGENT_PROFILE", "qualified-before");
  try {
    const installations = Array.from({ length: 1000 }, (_, index) => ({
      ...readinessInput,
      githubRepositoryId: String(100000 + index),
      repositoryFullName: `acme/project-${index}`,
      owner: "acme",
      name: `project-${index}`,
      actionRef: versionedActionRef,
      codexSessionMode: "account-gateway" as const,
    }));
    const installedSources = new Map(
      installations.map((installation) => [
        installation.repositoryFullName,
        renderAccountGatewayWorkflow({
          actionRef: installation.actionRef,
          apiUrl: "https://app.reviewrouter.dev",
          githubRepositoryId: installation.githubRepositoryId,
        }).content,
      ]),
    );
    vi.stubEnv("REVIEW_ROUTER_AGENT_PROFILE", "qualified-after");
    const nextProducer = `777genius/review-router@${"b".repeat(40)}`;
    let reads = 0;
    let writes = 0;
    const workflowProbe = new OctokitRepositoryWorkflowProbe({
      createRequester: async () => ({
        request: async (route, parameters) => {
          if (route !== "GET /repos/{owner}/{repo}/contents/{path}") {
            writes++;
            throw new Error("unexpected_workflow_mutation");
          }
          reads++;
          expect([
            ".github/workflows/reviewrouter-review.yml",
            defaultWorkflowPath,
            defaultCodexRotatingWorkflowPath,
            defaultInteractionWorkflowPath,
          ]).toContain(parameters?.path);
          expect(parameters?.ref).toBe("main");
          if (
            parameters?.path !== ".github/workflows/reviewrouter-review.yml"
          ) {
            throw Object.assign(new Error("not found"), { status: 404 });
          }
          const source = installedSources.get(
            `${parameters?.owner}/${parameters?.repo}`,
          );
          if (!source) throw new Error("unknown_installation");
          return {
            data: {
              type: "file",
              encoding: "base64",
              content: Buffer.from(source).toString("base64"),
            },
          };
        },
      }),
    });
    for (const installation of installations) {
      expect(
        await isWorkflowSetupAlreadyCurrent(
          {
            ...installation,
            actionRef: nextProducer,
          },
          {
            workflowProbe,
            resolvePublicApiUrl: () => "https://app.reviewrouter.dev",
          },
        ),
      ).toBe(true);
    }
    expect(reads).toBe(4000);
    expect(writes).toBe(0);
    expect(installedSources.size).toBe(1000);
  } finally {
    vi.unstubAllEnvs();
  }
});

const v4SecretNamespace = createVersionedProviderSecretNamespace({
  scope: {
    repositoryId: "123456",
    providerInstanceId: versionedProviderInstanceId,
  },
  namespaceId: "sns_0123456789abcdef0123456789abcdef",
  epoch: 4,
  name: "REVIEWROUTER_CODEX_AUTH_JSON_R123456_Pb3d5f6be619a10be_E4_0123456789abcdef0123456789abcdef",
});
const v5SecretNamespace = createVersionedProviderSecretNamespace({
  scope: {
    repositoryId: "123456",
    providerInstanceId: versionedProviderInstanceId,
  },
  namespaceId: "sns_abcdef0123456789abcdef0123456789",
  epoch: 5,
  name: "REVIEWROUTER_CODEX_AUTH_JSON_R123456_Pb3d5f6be619a10be_E5_abcdef0123456789abcdef0123456789",
});

function canonicalV4Workflow(
  secretNamespace: typeof v4SecretNamespace = v4SecretNamespace,
): string {
  return renderCodexRotatingAdvisoryWorkflow({
    actionRef: versionedActionRef,
    apiUrl: "https://api.reviewrouter.org",
    providerInstanceId: versionedProviderInstanceId,
    reviewActionV2Mode: CodexRotatingReviewActionV2Mode.T0,
    workflowSchemaVersion:
      CodexRotatingT0WorkflowSchemaVersion.VersionedSecretNamespaceV4,
    activeSecretNamespace: secretNamespace,
  });
}

function canonicalV3InteractionWorkflow(): string {
  return renderCodexRotatingInteractionWorkflow({
    actionRef: versionedActionRef,
    apiUrl: "https://api.reviewrouter.org",
    runtimeConfigMode: "oidc",
  });
}

function canonicalV5Workflow(): string {
  return renderCodexRotatingAdvisoryWorkflow({
    actionRef: versionedActionRef,
    apiUrl: "https://api.reviewrouter.org",
    providerInstanceId: versionedProviderInstanceId,
    reviewActionV2Mode: CodexRotatingReviewActionV2Mode.T0,
    workflowSchemaVersion:
      CodexRotatingT0WorkflowSchemaVersion.VersionedSecretNamespaceV5,
    activeSecretNamespace: v5SecretNamespace,
  });
}

function checkVersionedWorkflowReadiness(
  input: {
    readonly workflow: string;
    readonly workflowSchemaVersion:
      | CodexRotatingT0WorkflowSchemaVersion.VersionedSecretNamespaceV4
      | CodexRotatingT0WorkflowSchemaVersion.VersionedSecretNamespaceV5;
    readonly secretNamespace: typeof v4SecretNamespace;
  },
  interactionWorkflow = canonicalV3InteractionWorkflow(),
): Promise<boolean> {
  const probe = new OctokitRepositoryWorkflowProbe({
    createRequester: async () => ({
      request: async (_route, parameters) => ({
        data: {
          type: "file",
          encoding: "base64",
          content: Buffer.from(
            parameters?.path === defaultInteractionWorkflowPath
              ? interactionWorkflow
              : input.workflow,
          ).toString("base64"),
        },
      }),
    }),
  });

  return isWorkflowSetupAlreadyCurrent(
    {
      ...readinessInput,
      actionRef: versionedActionRef,
      codexRotatingProviderInstanceId: versionedProviderInstanceId,
      codexRotatingReviewActionV2Mode: CodexRotatingReviewActionV2Mode.T0,
      codexRotatingWorkflowSchemaVersion: input.workflowSchemaVersion,
      codexRotatingWorkflowSecretNamespace: input.secretNamespace,
    },
    {
      workflowProbe: probe,
      resolvePublicApiUrl: () => "https://api.reviewrouter.org",
    },
  );
}

function checkV4WorkflowReadiness(
  workflow: string,
  interactionWorkflow = canonicalV3InteractionWorkflow(),
): Promise<boolean> {
  return checkVersionedWorkflowReadiness(
    {
      workflow,
      workflowSchemaVersion:
        CodexRotatingT0WorkflowSchemaVersion.VersionedSecretNamespaceV4,
      secretNamespace: v4SecretNamespace,
    },
    interactionWorkflow,
  );
}

function checkV5WorkflowReadiness(workflow: string): Promise<boolean> {
  return checkVersionedWorkflowReadiness({
    workflow,
    workflowSchemaVersion:
      CodexRotatingT0WorkflowSchemaVersion.VersionedSecretNamespaceV5,
    secretNamespace: v5SecretNamespace,
  });
}

describe("workflow setup readiness", () => {
  it("treats the workflow as current only when the expected action ref is present", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(readinessInput, { workflowProbe: probe }),
    ).resolves.toBe(true);

    expect(probe.input).toMatchObject({
      githubInstallationId: readinessInput.githubInstallationId,
      owner: readinessInput.owner,
      name: readinessInput.name,
      defaultBranch: readinessInput.defaultBranch,
      workflowPath: defaultWorkflowPath,
      expectedActionRef: readinessInput.actionRef,
    });
  });

  it("does not block setup when the workflow is missing or outdated", async () => {
    await expect(
      isWorkflowSetupAlreadyCurrent(readinessInput, {
        workflowProbe: new CapturingWorkflowProbe({ status: "missing" }),
      }),
    ).resolves.toBe(false);
    await expect(
      isWorkflowSetupAlreadyCurrent(readinessInput, {
        workflowProbe: new CapturingWorkflowProbe({
          status: "present",
          expectedActionRefFound: false,
        }),
      }),
    ).resolves.toBe(false);
  });

  it("does not skip setup when discussion replies are being enabled", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(
        { ...readinessInput, discussionMode: "suggest" },
        { workflowProbe: probe },
      ),
    ).resolves.toBe(false);

    expect(probe.input).toBeNull();
  });

  it("requires Claude workflow capability markers when checking Claude readiness", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
      expectedContentMarkersFound: true,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(
        { ...readinessInput, providerKind: "claude" },
        { workflowProbe: probe },
      ),
    ).resolves.toBe(true);

    expect(probe.input?.expectedContentMarkerGroups).toEqual([
      [
        ".github/workflows/reviewrouter-reusable.yml",
        "CLAUDE_CODE_OAUTH_TOKEN",
      ],
      [
        "Install Claude Code CLI",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "Skip fork pull requests",
      ],
    ]);
  });

  it("requires MiMo secret and public engine markers before skipping setup", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
      expectedContentMarkersFound: true,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(
        { ...readinessInput, providerKind: "codex-mimo" },
        { workflowProbe: probe },
      ),
    ).resolves.toBe(true);

    expect(probe.input?.expectedContentMarkerGroups).toEqual([
      [
        ".github/workflows/reviewrouter-reusable.yml",
        "MIMO_TOKEN_PLAN_API_KEY",
        "codex-mimo/",
      ],
      [
        "Install Codex CLI",
        "MIMO_TOKEN_PLAN_API_KEY",
        "codex-mimo/",
        "Require MiMo Token Plan API key",
        "Skip fork pull requests",
      ],
    ]);
  });

  it("requires conflict fallback markers before skipping setup when fallback rollout is enabled", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
      expectedContentMarkersFound: true,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(
        { ...readinessInput, conflictReviewFallbackEnabled: true },
        { workflowProbe: probe },
      ),
    ).resolves.toBe(true);

    expect(probe.input?.expectedContentMarkerGroups).toEqual([
      [
        ".github/workflows/reviewrouter-reusable.yml",
        ".github/workflows/reviewrouter-conflict-reusable.yml",
        "repository_dispatch:",
        "types: [reviewrouter_conflict_review]",
        "conflict-review:",
        "github.event_name == 'repository_dispatch'",
        "github.event.action == 'reviewrouter_conflict_review'",
        "review_kind: conflict-head",
        "conflict_repository_id:",
        "conflict_dispatch_event_type:",
        "conflict_dispatch_id:",
      ],
    ]);
  });

  it("requires both Claude and conflict markers when both capabilities are needed", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
      expectedContentMarkersFound: false,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(
        {
          ...readinessInput,
          providerKind: "claude",
          conflictReviewFallbackEnabled: true,
        },
        { workflowProbe: probe },
      ),
    ).resolves.toBe(false);

    expect(probe.input?.expectedContentMarkerGroups).toEqual([
      [
        ".github/workflows/reviewrouter-reusable.yml",
        "CLAUDE_CODE_OAUTH_TOKEN",
        ".github/workflows/reviewrouter-conflict-reusable.yml",
        "repository_dispatch:",
        "types: [reviewrouter_conflict_review]",
        "conflict-review:",
        "github.event_name == 'repository_dispatch'",
        "github.event.action == 'reviewrouter_conflict_review'",
        "review_kind: conflict-head",
        "conflict_repository_id:",
        "conflict_dispatch_event_type:",
        "conflict_dispatch_id:",
      ],
    ]);
  });

  it("requires a workflow update when a current action ref lacks Claude markers", async () => {
    await expect(
      isWorkflowSetupAlreadyCurrent(
        { ...readinessInput, providerKind: "claude" },
        {
          workflowProbe: new CapturingWorkflowProbe({
            status: "present",
            expectedActionRefFound: true,
            expectedContentMarkersFound: false,
          }),
        },
      ),
    ).resolves.toBe(false);
  });

  it("checks the dedicated rotating Codex workflow path and markers", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
      expectedContentMarkersFound: true,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(
        {
          ...readinessInput,
          actionRef:
            "777genius/review-router@0123456789abcdef0123456789abcdef01234567",
          codexRotatingProviderInstanceId: "codex-rotating:123456",
          codexRotatingClaudeCodeOAuthTokenSecret: true,
          codexRotatingOpenRouterApiKeySecret: true,
          conflictReviewFallbackEnabled: true,
        },
        { workflowProbe: probe },
      ),
    ).resolves.toBe(true);

    expect(probe.input).toMatchObject({
      workflowPath: defaultCodexRotatingWorkflowPath,
      expectedActionRef:
        "777genius/review-router@0123456789abcdef0123456789abcdef01234567",
      expectedContentMarkerGroups: [
        [
          "name: ReviewRouter Codex OAuth",
          "permissions: {}\n\njobs:",
          "pull_request_target:",
          "    permissions:\n      id-token: write",
          "mode: codex-oauth-rotating",
          "vars.REVIEW_ROUTER_REVIEW_DRAFTS == 'true'",
          "review-drafts: ${{ vars.REVIEW_ROUTER_REVIEW_DRAFTS == 'true' }}",
          "max-changed-lines: ${{ vars.REVIEW_ROUTER_MAX_CHANGED_LINES }}",
          "timeout-minutes: ${{ fromJSON(vars.REVIEW_ROUTER_TIMEOUT_MINUTES || '60') }}",
          "review-timeout-minutes: ${{ vars.REVIEW_ROUTER_TIMEOUT_MINUTES || '60' }}",
          'provider-instance-id: "codex-rotating:123456"',
          "auth-json: ${{ secrets.REVIEWROUTER_CODEX_AUTH_JSON }}",
          "claude-code-oauth-token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}",
          "openrouter-api-key: ${{ secrets.OPENROUTER_API_KEY }}",
        ],
      ],
    });
    expect(probe.inputs[1]).toMatchObject({
      workflowPath: defaultInteractionWorkflowPath,
      expectedActionRef:
        "777genius/review-router@0123456789abcdef0123456789abcdef01234567",
    });
  });

  it("recognizes the approved author-gated v4 rotating discussion workflow as current", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
      expectedContentMarkersFound: true,
    });
    const apiUrl = "https://app.reviewrouter.dev";
    const input = {
      ...readinessInput,
      actionRef: versionedActionRef,
      codexRotatingProviderInstanceId: versionedProviderInstanceId,
      discussionMode: "suggest" as const,
    };
    await expect(
      isWorkflowSetupAlreadyCurrent(input, {
        workflowProbe: probe,
        resolvePublicApiUrl: () => apiUrl,
      }),
    ).resolves.toBe(true);

    const interactionProbe = probe.inputs.find(
      (candidate) => candidate.workflowPath === defaultInteractionWorkflowPath,
    );
    const validator = interactionProbe?.expectedContentValidator;
    expect(validator).toBeTypeOf("function");
    const options = {
      actionRef: versionedActionRef,
      apiUrl,
      runtimeConfigMode: "oidc" as const,
      discussionMode: "suggest" as const,
    };
    const currentSource = renderCodexRotatingInteractionWorkflow(options);
    const legacySource =
      renderCanonicalCodexRotatingInteractionWorkflowV3(options);
    expect(validator?.(currentSource)).toBe(true);
    expect(validator?.(legacySource)).toBe(false);
  });

  it("never probes the standard Codex workflow for the isolated repository", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "missing",
    });

    await isWorkflowSetupAlreadyCurrent(
      {
        ...readinessInput,
        githubRepositoryId: "1228051727",
        repositoryFullName: "777genius/review-router-saas-e2e",
        codexRotatingProviderInstanceId: "codex-rotating:1228051727",
      },
      { workflowProbe: probe },
    );

    expect(probe.input?.workflowPath).toBe(
      ".github/workflows/reviewrouter-quality-stand.yml",
    );
    expect(probe.input?.workflowPath).not.toBe(
      defaultCodexRotatingWorkflowPath,
    );
  });

  it("requires the isolated quality repository default branch to be exactly main", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(
        {
          ...readinessInput,
          githubRepositoryId: "1228051727",
          repositoryFullName: "777genius/review-router-saas-e2e",
          defaultBranch: "trunk",
          codexRotatingProviderInstanceId: "codex-rotating:1228051727",
        },
        { workflowProbe: probe },
      ),
    ).resolves.toBe(false);
    expect(probe.input).toBeNull();
  });

  it.each([
    ["exact generated content", (workflow: string) => workflow, true],
    [
      "standard trigger substituted",
      (workflow: string) =>
        workflow.replace("  workflow_dispatch:", "  pull_request_target:"),
      false,
    ],
    [
      "repository identity guard removed",
      (workflow: string) =>
        workflow.replace("github.repository_id == '1228051727'", "true"),
      false,
    ],
    [
      "public API URL changed",
      (workflow: string) =>
        workflow.replace(
          "https://api.reviewrouter.org",
          "https://attacker.example",
        ),
      false,
    ],
  ])(
    "validates isolated readiness with the isolated parser: %s",
    async (_case, mutate, expected) => {
      const namespace = createVersionedProviderSecretNamespace({
        scope: {
          repositoryId: "1228051727",
          providerInstanceId: "codex-rotating:1228051727",
        },
        namespaceId: "sns_e9c2956ba412321fa27816e6cee3bd06",
        epoch: 2n,
        name: "REVIEWROUTER_CODEX_AUTH_JSON_R1228051727_P01cfca27f31e5f85_E2_e9c2956ba412321fa27816e6cee3bd06",
      });
      const workflow = mutate(
        renderCanonicalIsolatedQualityWorkflow({
          actionRef: versionedActionRef,
          apiUrl: "https://api.reviewrouter.org",
          providerInstanceId: "codex-rotating:1228051727",
          activeSecretNamespace: namespace,
        }),
      );
      const workflowProbe: RepositoryWorkflowProbePort = {
        probeWorkflow: async (input) => {
          if (
            input.workflowPath === defaultWorkflowPath ||
            input.workflowPath === defaultCodexRotatingWorkflowPath
          ) {
            return { status: "missing" };
          }
          const probedWorkflow =
            input.workflowPath === defaultInteractionWorkflowPath
              ? canonicalV3InteractionWorkflow()
              : workflow;
          const valid =
            input.expectedContentValidator?.(probedWorkflow) ?? true;
          return {
            status: "present",
            expectedActionRefFound: true,
            expectedContentMarkersFound: valid,
          };
        },
      };

      await expect(
        isWorkflowSetupAlreadyCurrent(
          {
            ...readinessInput,
            githubRepositoryId: "1228051727",
            repositoryFullName: "777genius/review-router-saas-e2e",
            actionRef: versionedActionRef,
            codexRotatingProviderInstanceId: "codex-rotating:1228051727",
            codexRotatingWorkflowSchemaVersion:
              CodexRotatingT0WorkflowSchemaVersion.VersionedSecretNamespaceV5,
            codexRotatingWorkflowSecretNamespace: namespace,
          },
          {
            workflowProbe,
            resolvePublicApiUrl: () => "https://api.reviewrouter.org",
          },
        ),
      ).resolves.toBe(expected);
      expect(isolatedQualityWorkflowPath).toBe(
        ".github/workflows/reviewrouter-quality-stand.yml",
      );
    },
  );

  it.each([defaultWorkflowPath, defaultCodexRotatingWorkflowPath])(
    "does not treat isolated setup as current while competing workflow %s survives",
    async (competingWorkflowPath) => {
      const namespace = createVersionedProviderSecretNamespace({
        scope: {
          repositoryId: "1228051727",
          providerInstanceId: "codex-rotating:1228051727",
        },
        namespaceId: "sns_e9c2956ba412321fa27816e6cee3bd06",
        epoch: 2n,
        name: "REVIEWROUTER_CODEX_AUTH_JSON_R1228051727_P01cfca27f31e5f85_E2_e9c2956ba412321fa27816e6cee3bd06",
      });
      const qualityWorkflow = renderCanonicalIsolatedQualityWorkflow({
        actionRef: versionedActionRef,
        apiUrl: "https://api.reviewrouter.org",
        providerInstanceId: "codex-rotating:1228051727",
        activeSecretNamespace: namespace,
      });
      const workflowProbe: RepositoryWorkflowProbePort = {
        probeWorkflow: async (input) => {
          if (input.workflowPath === competingWorkflowPath) {
            return {
              status: "present",
              expectedActionRefFound: true,
            };
          }
          if (
            input.workflowPath === defaultWorkflowPath ||
            input.workflowPath === defaultCodexRotatingWorkflowPath
          ) {
            return { status: "missing" };
          }
          const workflow =
            input.workflowPath === isolatedQualityWorkflowPath
              ? qualityWorkflow
              : canonicalV3InteractionWorkflow();
          return {
            status: "present",
            expectedActionRefFound: true,
            expectedContentMarkersFound:
              input.expectedContentValidator?.(workflow) ?? true,
          };
        },
      };

      await expect(
        isWorkflowSetupAlreadyCurrent(
          {
            ...readinessInput,
            githubRepositoryId: "1228051727",
            repositoryFullName: "777genius/review-router-saas-e2e",
            actionRef: versionedActionRef,
            codexRotatingProviderInstanceId: "codex-rotating:1228051727",
            codexRotatingWorkflowSchemaVersion:
              CodexRotatingT0WorkflowSchemaVersion.VersionedSecretNamespaceV5,
            codexRotatingWorkflowSecretNamespace: namespace,
          },
          { workflowProbe },
        ),
      ).resolves.toBe(false);
    },
  );

  it("requires fork sandbox markers when rotating Codex fork mode is enabled", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
      expectedContentMarkersFound: true,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(
        {
          ...readinessInput,
          actionRef:
            "777genius/review-router@0123456789abcdef0123456789abcdef01234567",
          codexRotatingProviderInstanceId: "codex-rotating:123456",
          forkAgenticSandboxEnabled: true,
        },
        { workflowProbe: probe },
      ),
    ).resolves.toBe(true);

    expect(probe.input).not.toBeNull();
    expect(probe.input!.expectedContentMarkerGroups?.[0]).toEqual(
      expect.arrayContaining([
        "pull_request_target:",
        "fork-sandbox-review:",
        "vars.REVIEW_ROUTER_FORK_AGENTIC_SANDBOX == 'certified'",
        "mode: fork-agentic-sandbox",
        "REVIEW_ROUTER_PR_WORKSPACE: ${{ github.workspace }}/safe-workspace",
      ]),
    );
  });

  it("requires client-triggered T0 schema-v2 markers before skipping migration", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
      expectedContentMarkersFound: true,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(
        {
          ...readinessInput,
          actionRef:
            "777genius/review-router@0123456789abcdef0123456789abcdef01234567",
          codexRotatingProviderInstanceId: "codex-rotating:123456",
          codexRotatingReviewActionV2Mode: CodexRotatingReviewActionV2Mode.T0,
          codexRotatingWorkflowSchemaVersion:
            CodexRotatingT0WorkflowSchemaVersion.ClientTriggeredV2,
        },
        { workflowProbe: probe },
      ),
    ).resolves.toBe(true);

    expect(probe.input?.expectedContentMarkerGroups?.[0]).toEqual(
      expect.arrayContaining([
        "pull_request:",
        ".github/workflows/reviewrouter-t0-reusable.yml@",
        'provider_instance_id: "codex-rotating:123456"',
        "workflow_schema_version: 2",
      ]),
    );
    expect(probe.input?.expectedContentMarkerGroups?.[0]).not.toContain(
      "pull_request_target:",
    );
  });

  it("requires client-triggered T0 schema-v3 lifecycle markers", async () => {
    const probe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
      expectedContentMarkersFound: true,
    });

    await expect(
      isWorkflowSetupAlreadyCurrent(
        {
          ...readinessInput,
          actionRef:
            "777genius/review-router@0123456789abcdef0123456789abcdef01234567",
          codexRotatingProviderInstanceId: "codex-rotating:123456",
          codexRotatingReviewActionV2Mode: CodexRotatingReviewActionV2Mode.T0,
          codexRotatingWorkflowSchemaVersion:
            CodexRotatingT0WorkflowSchemaVersion.ClientTriggeredLifecycleV3,
        },
        { workflowProbe: probe },
      ),
    ).resolves.toBe(true);

    expect(probe.input?.expectedContentMarkerGroups?.[0]).toEqual(
      expect.arrayContaining([
        "workflow_schema_version: 3",
        "review_timeout_minutes: ${{ fromJSON(vars.REVIEW_ROUTER_TIMEOUT_MINUTES || '240') }}",
      ]),
    );
  });

  it("accepts a canonical schema-v4 workflow when setup PR metadata is missing", async () => {
    await expect(checkV4WorkflowReadiness(canonicalV4Workflow())).resolves.toBe(
      true,
    );
  });

  it("does not treat the prior V2 interaction workflow as current", async () => {
    await expect(
      checkV4WorkflowReadiness(
        canonicalV4Workflow(),
        renderCanonicalCodexRotatingInteractionWorkflowV2({
          actionRef: versionedActionRef,
          apiUrl: "https://api.reviewrouter.org",
          runtimeConfigMode: "oidc",
        }),
      ),
    ).resolves.toBe(false);
  });

  it("accepts a canonical schema-v5 workflow when setup PR metadata is missing", async () => {
    await expect(checkV5WorkflowReadiness(canonicalV5Workflow())).resolves.toBe(
      true,
    );
  });

  it("rejects a standard versioned workflow whose public API URL changed", async () => {
    await expect(
      checkV5WorkflowReadiness(
        canonicalV5Workflow().replace(
          "https://api.reviewrouter.org",
          "https://attacker.example",
        ),
      ),
    ).resolves.toBe(false);
  });

  it("rejects a schema-v5 workflow with a mismatched secret namespace", async () => {
    await expect(
      checkV5WorkflowReadiness(
        canonicalV5Workflow().replaceAll(
          v5SecretNamespace.name,
          v4SecretNamespace.name,
        ),
      ),
    ).resolves.toBe(false);
  });

  it("rejects a schema-v4 workflow when schema v5 is expected", async () => {
    await expect(
      checkV5WorkflowReadiness(canonicalV4Workflow(v5SecretNamespace)),
    ).resolves.toBe(false);
  });

  it.each([
    [
      "missing same-repository guard",
      (workflow: string) =>
        workflow.replace(
          " && github.event.pull_request.head.repo.full_name == github.repository",
          "",
        ),
    ],
    [
      "missing Bot guard",
      (workflow: string) =>
        workflow.replace(
          " && github.event.pull_request.user.type != 'Bot'",
          "",
        ),
    ],
    [
      "commented same-repository guard",
      (workflow: string) =>
        workflow
          .replace(
            " && github.event.pull_request.head.repo.full_name == github.repository",
            "",
          )
          .replace(
            "    concurrency:",
            "    # github.event.pull_request.head.repo.full_name == github.repository\n    concurrency:",
          ),
    ],
    [
      "commented Bot guard",
      (workflow: string) =>
        workflow
          .replace(" && github.event.pull_request.user.type != 'Bot'", "")
          .replace(
            "    concurrency:",
            "    # github.event.pull_request.user.type != 'Bot'\n    concurrency:",
          ),
    ],
    [
      "wrong trigger",
      (workflow: string) =>
        workflow
          .replace("  pull_request_target:", "  pull_request:")
          .replace(
            "github.event_name == 'pull_request_target'",
            "github.event_name == 'pull_request'",
          ),
    ],
    [
      "commented trigger",
      (workflow: string) =>
        workflow.replace(
          "  pull_request_target:\n    types: [opened, synchronize, reopened, ready_for_review, converted_to_draft]",
          "  # pull_request_target:\n  #   types: [opened, synchronize, reopened, ready_for_review, converted_to_draft]",
        ),
    ],
  ])("rejects schema v4 with %s", async (_label, mutateWorkflow) => {
    await expect(
      checkV4WorkflowReadiness(mutateWorkflow(canonicalV4Workflow())),
    ).resolves.toBe(false);
  });
});

it.each(["current", "other-secret", "other-runtime", "old-wrapper"])(
  "attests the direct OpenRouter caller: %s",
  async (scenario) => {
    let source = renderProviderApiWorkflow({
      actionRef: versionedActionRef,
      apiUrl: "https://app.reviewrouter.dev",
    }).content;
    if (scenario === "old-wrapper")
      source = source.replace(
        ".github/workflows/reviewrouter-execution-reusable.yml@",
        ".github/workflows/reviewrouter-reusable.yml@",
      );
    if (scenario === "other-secret")
      source = source.replace(
        "secrets.OPENROUTER_API_KEY",
        "secrets.OTHER_KEY",
      );
    if (scenario === "other-runtime")
      source = source.replace(
        "runtime_ref: 0123456789abcdef0123456789abcdef01234567",
        `runtime_ref: ${"b".repeat(40)}`,
      );
    const current = await isWorkflowSetupAlreadyCurrent(
      {
        ...readinessInput,
        actionRef: versionedActionRef,
        providerApiAuthMode: "openrouter-api",
      },
      {
        resolvePublicApiUrl: () => "https://app.reviewrouter.dev",
        workflowProbe: new OctokitRepositoryWorkflowProbe({
          createRequester: async () => ({
            request: async (_route, parameters) => {
              if (
                parameters?.path !== ".github/workflows/reviewrouter-review.yml"
              )
                throw Object.assign(new Error("missing"), { status: 404 });
              return {
                data: {
                  type: "file",
                  encoding: "base64",
                  content: Buffer.from(source).toString("base64"),
                },
              };
            },
          }),
        }),
      },
    );
    expect(current).toBe(scenario === "current");
  },
);

it.each([
  "current",
  "other-secret",
  "mixed-auth",
  "other-pin",
  "competing-caller",
])(
  "attests native Claude source and refuses competing credentials or callers: %s",
  async (scenario) => {
    let source = renderClaudeSubscriptionWorkflow({
      actionRef: versionedActionRef,
      apiUrl: "https://app.reviewrouter.dev",
    }).content;
    if (scenario === "other-secret")
      source = source.replace(
        "secrets.CLAUDE_CODE_OAUTH_TOKEN",
        "secrets.OTHER_TOKEN",
      );
    if (scenario === "mixed-auth")
      source = source.replace(
        "subscription_auth_mode: claude-oauth",
        "subscription_auth_mode: claude-oauth\n      provider_api_auth_mode: openrouter-api",
      );
    if (scenario === "other-pin")
      source = source.replace(
        "runtime_ref: 0123456789abcdef0123456789abcdef01234567",
        `runtime_ref: ${"b".repeat(40)}`,
      );
    const current = await isWorkflowSetupAlreadyCurrent(
      {
        ...readinessInput,
        actionRef: versionedActionRef,
        subscriptionAuthMode: "claude-oauth",
      },
      {
        resolvePublicApiUrl: () => "https://app.reviewrouter.dev",
        workflowProbe: new OctokitRepositoryWorkflowProbe({
          createRequester: async () => ({
            request: async (_route, parameters) => {
              if (
                parameters?.path !==
                  ".github/workflows/reviewrouter-review.yml" &&
                !(
                  scenario === "competing-caller" &&
                  parameters?.path === defaultWorkflowPath
                )
              )
                throw Object.assign(new Error("missing"), { status: 404 });
              return {
                data: {
                  type: "file",
                  encoding: "base64",
                  content: Buffer.from(source).toString("base64"),
                },
              };
            },
          }),
        }),
      },
    );
    expect(current).toBe(scenario === "current");
  },
);

it.each(["current", "missing", "stale"])(
  "Gateway readiness requires its qualified interaction caller: %s",
  async (scenario) => {
    const apiUrl = "https://app.reviewrouter.dev";
    const runtimeSha = "a".repeat(40);
    const review = renderAccountGatewayWorkflow({
      actionRef: versionedActionRef,
      apiUrl,
      githubRepositoryId: readinessInput.githubRepositoryId,
    });
    const interaction = renderAccountGatewayInteractionWorkflow({
      runtimeSha: scenario === "stale" ? "b".repeat(40) : runtimeSha,
      apiUrl,
    });
    const files = new Map<string, string>([[review.path, review.content]]);
    if (scenario !== "missing")
      files.set(interaction.path, interaction.content);
    const probe = new OctokitRepositoryWorkflowProbe({
      createRequester: async () => ({
        request: async (_route, parameters) => {
          const source = files.get(String(parameters?.path));
          if (!source)
            throw Object.assign(new Error("missing"), { status: 404 });
          return {
            data: {
              type: "file",
              encoding: "base64",
              content: Buffer.from(source).toString("base64"),
            },
          };
        },
      }),
    });
    expect(
      await isWorkflowSetupAlreadyCurrent(
        {
          ...readinessInput,
          actionRef: versionedActionRef,
          codexSessionMode: "account-gateway",
          gatewayInteractionRuntimeSha: runtimeSha,
          discussionMode: "suggest",
        },
        { workflowProbe: probe, resolvePublicApiUrl: () => apiUrl },
      ),
    ).toBe(scenario === "current");
  },
);
it("Gateway suggest readiness stays closed without qualified interaction runtime", async () => {
  const probe = new CapturingWorkflowProbe({ status: "missing" });
  expect(
    await isWorkflowSetupAlreadyCurrent(
      {
        ...readinessInput,
        codexSessionMode: "account-gateway",
        discussionMode: "suggest",
      },
      { workflowProbe: probe },
    ),
  ).toBe(false);
  expect(probe.inputs).toHaveLength(0);
});

it.each(["current", "missing", "stale", "source-stamp"] as const)(
  "v2 mechanism coverage still requires the normal exact interaction caller: %s",
  async (scenario) => {
    const apiUrl = "https://app.reviewrouter.dev";
    const capability = conversationCapabilityFixture();
    if (scenario === "source-stamp")
      capability.sourceProfile.accountPolicySourceDigest = "0".repeat(64);
    const runtimeSha = qualifiedGatewayInteractionRuntimeSha(
      {
        REVIEW_ROUTER_CONVERSATION_QUALIFICATION: JSON.stringify(capability),
        REVIEW_ROUTER_GATEWAY_INTERACTION_RUNTIME_SHA: capability.runtimeSha,
      },
      { workspaceId: "new-workspace", repositoryId: "new-repository" },
    );
    if (scenario === "source-stamp") {
      expect(runtimeSha).toBeUndefined();
      const probe = new CapturingWorkflowProbe({ status: "missing" });
      expect(
        await isWorkflowSetupAlreadyCurrent(
          {
            ...readinessInput,
            actionRef: versionedActionRef,
            codexSessionMode: "account-gateway",
            discussionMode: "suggest",
          },
          { workflowProbe: probe },
        ),
      ).toBe(false);
      expect(probe.inputs).toHaveLength(0);
      return;
    }
    expect(runtimeSha).toBe(capability.runtimeSha);
    if (!runtimeSha) throw new Error("synthetic_capability_did_not_apply");
    const review = renderAccountGatewayWorkflow({
      actionRef: versionedActionRef,
      apiUrl,
      githubRepositoryId: readinessInput.githubRepositoryId,
    });
    const interaction = renderAccountGatewayInteractionWorkflow({
      runtimeSha: scenario === "stale" ? "b".repeat(40) : runtimeSha,
      apiUrl,
    });
    const probe = new OctokitRepositoryWorkflowProbe({
      createRequester: async () => ({
        request: async (_route, parameters) => {
          const source =
            parameters?.path === review.path
              ? review.content
              : parameters?.path === interaction.path && scenario !== "missing"
                ? interaction.content
                : null;
          if (!source)
            throw Object.assign(new Error("missing"), { status: 404 });
          return {
            data: {
              type: "file",
              encoding: "base64",
              content: Buffer.from(source).toString("base64"),
            },
          };
        },
      }),
    });
    expect(
      await isWorkflowSetupAlreadyCurrent(
        {
          ...readinessInput,
          actionRef: versionedActionRef,
          codexSessionMode: "account-gateway",
          gatewayInteractionRuntimeSha: runtimeSha,
          discussionMode: "suggest",
        },
        { workflowProbe: probe, resolvePublicApiUrl: () => apiUrl },
      ),
    ).toBe(scenario === "current");
  },
);

it.each([
  { name: "legacy", extra: {}, resolutionCalls: 0, result: true },
  {
    name: "invalid MCP selection",
    extra: { mcpSecrets: { KEY: "SECRET" } },
    resolutionCalls: 0,
    result: false,
  },
  {
    name: "invalid discussion selection",
    extra: { discussionMode: "suggest" as const },
    resolutionCalls: 0,
    result: false,
  },
  {
    name: "managed",
    extra: { codexSessionMode: "account-gateway" as const },
    resolutionCalls: 1,
    result: false,
  },
  {
    name: "rotating",
    extra: { codexRotatingProviderInstanceId: "codex-rotating:123456" },
    resolutionCalls: 1,
    result: false,
  },
])(
  "preserves unavailable API URL admission for $name",
  async ({ extra, resolutionCalls, result }) => {
    const resolvePublicApiUrl = vi.fn(() => {
      throw new Error("missing_env:REVIEW_ROUTER_PUBLIC_API_URL");
    });
    const workflowProbe = new CapturingWorkflowProbe({
      status: "present",
      expectedActionRefFound: true,
    });
    await expect(
      isWorkflowSetupAlreadyCurrent(
        { ...readinessInput, ...extra },
        { workflowProbe, resolvePublicApiUrl },
      ),
    ).resolves.toBe(result);
    expect(resolvePublicApiUrl).toHaveBeenCalledTimes(resolutionCalls);
    expect(workflowProbe.inputs.length).toBe(result ? 1 : 0);
  },
);

it("preserves a secrets caller's explicit API URL configuration failure", async () => {
  const failure = new Error("missing_env:REVIEW_ROUTER_PUBLIC_API_URL");
  const workflowProbe = new CapturingWorkflowProbe({
    status: "present",
    expectedActionRefFound: true,
  });
  await expect(
    isWorkflowSetupAlreadyCurrent(
      { ...readinessInput, secretsRuntimeActionRef: versionedActionRef },
      {
        workflowProbe,
        resolvePublicApiUrl: () => {
          throw failure;
        },
      },
    ),
  ).rejects.toBe(failure);
  expect(workflowProbe.inputs).toEqual([]);
});
