import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkCodexSecretWriteBoundary } from "./check-codex-secret-write-boundary.mjs";

describe("Codex rotating secret write boundary", () => {
  it("accepts the checked-in audited adapters", () => {
    const result = checkCodexSecretWriteBoundary();
    expect(result).toMatchObject({ status: "pass" });
    expect(result.auditedAdapters).toContain(
      "apps/web/src/features/provider-setup/adapters/server/provider-api-key-github-gateway.ts",
    );
  });

  it("accepts hardened flags on continued reseed curl commands", () => {
    const source = readFileSync(
      join(process.cwd(), "scripts/reseed-codex-rotating-auth.sh"),
      "utf8",
    );
    expect(source).toContain("curl -q --fail-with-body");
    expect(source).toContain("--max-redirs 0");
    expect(checkCodexSecretWriteBoundary()).toMatchObject({ status: "pass" });
  });

  it("rejects a direct Octokit writer, unsupported retry knob, or V namespace", () => {
    const root = mkdtempSync(join(tmpdir(), "rr-write-boundary-"));
    mkdirSync(join(root, "apps/rogue"), { recursive: true });
    writeFileSync(
      join(root, "apps/rogue/write.ts"),
      "GH_HTTP_RETRY_MAX=0; REVIEWROUTER_CODEX_AUTH_JSON_V1_; createOrUpdateRepoSecret();",
    );
    expect(() => checkCodexSecretWriteBoundary(root)).toThrow(
      "direct Octokit secret PUT",
    );
  });

  const endpointCatalogue = `const endpoints = {
    actions: { createOrUpdateRepoSecret: ["PUT /repos/{owner}/{repo}/actions/secrets/{secret_name}"] },
    codespaces: { createOrUpdateRepoSecret: ["PUT /repos/{owner}/{repo}/codespaces/secrets/{secret_name}"] },
    dependabot: { "createOrUpdateRepoSecret": ["PUT /repos/{owner}/{repo}/dependabot/secrets/{secret_name}"] }
  };`;

  it("accepts static Octokit endpoint descriptors in a bundled SDK", () => {
    const root = mkdtempSync(join(tmpdir(), "rr-write-boundary-catalogue-"));
    mkdirSync(join(root, "action-dist"), { recursive: true });
    writeFileSync(join(root, "action-dist/index.cjs"), endpointCatalogue);

    expect(checkCodexSecretWriteBoundary(root)).toMatchObject({
      status: "pass",
    });
  });

  it.each([
    ["direct call", "octokit.rest.actions.createOrUpdateRepoSecret({});"],
    ["computed call", 'octokit.rest.actions["createOrUpdateRepoSecret"]({});'],
    [
      "aliased method",
      "const write = octokit.rest.actions.createOrUpdateRepoSecret; write({});",
    ],
    [
      "destructured method",
      "const { createOrUpdateRepoSecret: write } = octokit.rest.actions; write({});",
    ],
    [
      "descriptor used as a request",
      "octokit.request(...endpoints.actions.createOrUpdateRepoSecret);",
    ],
    [
      "executable descriptor initializer",
      'const rogue = { createOrUpdateRepoSecret: [octokit.request("PUT /repos/x/y/actions/secrets/SECRET")] };',
    ],
    [
      "invoked descriptor initializer",
      'const rogue = { createOrUpdateRepoSecret: ["PUT /repos/{owner}/{repo}/actions/secrets/{secret_name}"]({}) };',
    ],
    ["unparseable bundle", "const broken = ;"],
    [
      "catalogue-looking string",
      `const text = '{ createOrUpdateRepoSecret: ["PUT /repos/{owner}/{repo}/actions/secrets/{secret_name}"] }';`,
    ],
    [
      "catalogue-looking template",
      'const text = `{ createOrUpdateRepoSecret: ["PUT /repos/{owner}/{repo}/actions/secrets/{secret_name}"] }`;',
    ],
    [
      "catalogue-looking comment",
      '/* { createOrUpdateRepoSecret: ["PUT /repos/{owner}/{repo}/actions/secrets/{secret_name}"] } */',
    ],
    [
      "catalogue-looking regular expression",
      'const pattern = /[{ createOrUpdateRepoSecret: ["PUT /repos/{owner}/{repo}/actions/secrets/{secret_name}"] }]/;',
    ],
  ])("rejects %s alongside a static endpoint catalogue", (_, mutation) => {
    const root = mkdtempSync(join(tmpdir(), "rr-write-boundary-bundle-"));
    mkdirSync(join(root, "action-dist"), { recursive: true });
    writeFileSync(
      join(root, "action-dist/index.cjs"),
      `${endpointCatalogue}\n${mutation}`,
    );

    expect(() => checkCodexSecretWriteBoundary(root)).toThrow(
      "direct Octokit secret PUT outside audited gateway",
    );
  });

  it("rejects a direct provider route alongside a static endpoint catalogue", () => {
    const root = mkdtempSync(join(tmpdir(), "rr-write-boundary-route-"));
    mkdirSync(join(root, "action-dist"), { recursive: true });
    writeFileSync(
      join(root, "action-dist/index.cjs"),
      `${endpointCatalogue}\noctokit.request("PUT /repos/x/y/actions/secrets/SECRET");`,
    );

    expect(() => checkCodexSecretWriteBoundary(root)).toThrow(
      "provider secret PUT outside audited adapter",
    );
  });

  it.each([
    [
      "second rotating gh provider writer",
      "scripts/seed-codex-rotating-auth.sh",
      "gh secret set FIRST --no-store\ngh secret set SECOND --no-store",
    ],
    [
      "direct provider PUT",
      "apps/rogue/write.ts",
      'request("PUT /repos/{owner}/{repo}/actions/secrets/{secret_name}")',
    ],
    [
      "constructed provider endpoint in mts",
      "scripts/rogue-write.mts",
      'fetch(["https://api.github.com", "repos", owner, repo, "actions", "secrets", name].join("/"), { method: "PUT" })',
    ],
    [
      "constructed method and endpoint in cts",
      "apps/rogue/write.cts",
      'fetch(["repos", owner, repo, "actions", "secrets", name].join("/"), { method: ["P", "UT"].join("") })',
    ],
    [
      "workflow provider writer",
      ".github/actions/rogue/action.yml",
      'runs: { using: node20, main: writer.cjs } # method: "PUT" /repos/x/y/actions/secrets/name',
    ],
    [
      "ungated legacy seed",
      "scripts/seed-codex-auth.sh",
      "main() { gh secret set CODEX_AUTH_JSON; }",
    ],
  ])("rejects mutation: %s", (_, relativePath, source) => {
    const root = mkdtempSync(join(tmpdir(), "rr-write-boundary-mutation-"));
    const file = join(root, relativePath);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, source);
    expect(() => checkCodexSecretWriteBoundary(root)).toThrow();
  });

  it.each([
    [
      "unaudited copy of the web one-shot writer",
      "apps/web/src/server/provider-api-key-github-gateway-copy.ts",
      1,
    ],
    [
      "second PUT inside the exact audited web path",
      "apps/web/src/features/provider-setup/adapters/server/provider-api-key-github-gateway.ts",
      2,
    ],
  ])(
    "rejects provider writes outside exact audited adapter content: %s",
    (_, relativePath, putCount) => {
      const root = mkdtempSync(
        join(tmpdir(), "rr-provider-key-write-boundary-"),
      );
      const source = readFileSync(
        join(
          process.cwd(),
          "apps/web/src/features/provider-setup/adapters/server/provider-api-key-github-gateway.ts",
        ),
        "utf8",
      );
      const target = join(root, relativePath);
      mkdirSync(join(target, ".."), { recursive: true });
      const extraPut = 'request("PUT /repos/x/y/actions/secrets/SECRET");\n';
      writeFileSync(target, putCount === 1 ? source : `${source}\n${extraPut}`);

      expect(() => checkCodexSecretWriteBoundary(root)).toThrow(
        putCount === 1
          ? "provider secret PUT outside audited adapter"
          : "audited one-shot gateway must expose exactly one provider PUT",
      );
    },
  );

  it("rejects an ambient-agent mutation in the audited web one-shot path", () => {
    const root = mkdtempSync(join(tmpdir(), "rr-provider-key-agent-boundary-"));
    const target = join(
      root,
      "apps/web/src/features/provider-setup/adapters/server/provider-api-key-github-gateway.ts",
    );
    mkdirSync(join(target, ".."), { recursive: true });
    const source = readFileSync(
      join(
        process.cwd(),
        "apps/web/src/features/provider-setup/adapters/server/provider-api-key-github-gateway.ts",
      ),
      "utf8",
    ).replace("agent: testAgent ?? false", "agent: undefined");
    writeFileSync(target, source);

    expect(() => checkCodexSecretWriteBoundary(root)).toThrow(
      "audited one-shot transport is missing pinned request invariants",
    );
  });

  it.each([
    [
      "encrypted payload omission",
      "encryptedValue:provider.encrypted_value",
      "encryptedPayload:provider.encrypted_value",
    ],
    ["key id omission", "keyId:provider.key_id", "providerKey:provider.key_id"],
    [
      "ledger curl without first-argument -q",
      "curl -q -fsS --max-redirs 0",
      "curl -fsS --max-redirs 0",
    ],
    [
      "ledger redirect following",
      "curl -q -fsS --max-redirs 0",
      "curl -q -fsSL --max-redirs 0",
    ],
    [
      "ledger redirect cap removal",
      "curl -q -fsS --max-redirs 0",
      "curl -q -fsS",
    ],
    [
      "dispatch adapter gains fail-fast mode",
      "curl -q -sS --max-redirs 0",
      "curl -q -fsS --max-redirs 0",
    ],
    [
      "ledger URL validation removal",
      "  validate_versioned_ledger_urls\n}",
      "}",
    ],
  ])("rejects rotating installer boundary mutation: %s", (_, from, to) => {
    const root = mkdtempSync(join(tmpdir(), "rr-write-boundary-installer-"));
    const target = join(root, "scripts/seed-codex-rotating-auth.sh");
    mkdirSync(join(target, ".."), { recursive: true });
    const source = readFileSync(
      join(process.cwd(), "scripts/seed-codex-rotating-auth.sh"),
      "utf8",
    );
    expect(source).toContain(from);
    writeFileSync(target, source.replace(from, to));

    expect(() => checkCodexSecretWriteBoundary(root)).toThrow(
      "rotating write is not the pinned one-shot adapter",
    );
  });

  it.each([
    ["dispatch call", "return dispatchSetupSecretUnderLock({"],
    ["transaction timeout", "{ timeout: 40_000"],
  ])("rejects a missing setup write ordering marker: %s", (_, marker) => {
    const root = mkdtempSync(join(tmpdir(), "rr-write-boundary-ordering-"));
    const auditedSources = [
      "apps/api/src/app.ts",
      "apps/web/src/features/codex-oauth-rotating/adapters/server/codex-rotating-setup-ledger.ts",
      "packages/features/provider-setup/src/infrastructure/prisma/prisma-codex-rotating-setup-payload-claim.ts",
      "packages/features/action-control-plane/src/application/services/codex-rotating-versioned-writeback-dispatcher.ts",
      "packages/features/action-control-plane/src/infrastructure/prisma/prisma-codex-rotating-oauth-repository.ts",
    ];
    writeFileSync(join(root, "package.json"), "{}");
    for (const relativePath of auditedSources) {
      const target = join(root, relativePath);
      mkdirSync(join(target, ".."), { recursive: true });
      cpSync(join(process.cwd(), relativePath), target);
    }
    const ledgerPath = join(
      root,
      "packages/features/provider-setup/src/infrastructure/prisma/prisma-codex-rotating-setup-payload-claim.ts",
    );
    const ledger = readFileSync(ledgerPath, "utf8");
    expect(ledger).toContain(marker);
    writeFileSync(
      ledgerPath,
      ledger.replace(marker, "ordering marker removed"),
    );

    expect(() => checkCodexSecretWriteBoundary(root)).toThrow(
      "setup secret PUT is not serialized by the setup identity transaction",
    );
  });
});
