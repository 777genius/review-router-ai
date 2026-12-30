import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { relatedTargetContextExtensionV1 } from "../packages/protocol-review-action-v2/src/generated/provider-invocation-manifest-v2";
import {
  verifyRelatedTargetReleaseProfile,
  verifyRelatedTargetGeneratedCapabilityDigests,
} from "./lib/review-related-target-release-profile.mjs";
import { relatedTargetCodexContextExtensionV1 } from "../packages/protocol-review-action-v2/src/generated/provider-invocation-manifest-v3";
import { bindRelatedTargetReleaseProfile } from "./lib/review-action-v2-release-manifests.mjs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("versioned related-target release metadata", () => {
  it("rejects forged digest constants or a mismatched Codex canonicalizer even when outer hashes match", () => {
    const f = fixture();
    const generatedDirectory = "src/control-plane/generated/review-action-v2";
    const names = [
      "review-ocr-related-context-rule.ts",
      "review-codex-related-output-schema.ts",
      "provider-invocation-manifest-v3.ts",
      "provider-invocation-manifest-v2.ts",
      "review-related-target-capability-digests.ts",
    ];
    const sources = Object.fromEntries(
      names.map((name) => [
        name,
        readFileSync(
          join(
            process.cwd(),
            "packages/protocol-review-action-v2/src/generated",
            name,
          ),
          "utf8",
        ),
      ]),
    );
    for (const name of names)
      f.write(`${generatedDirectory}/${name}`, sources[name]);
    f.git("add", generatedDirectory);
    f.git("commit", "-qm", "fixture generated contract");
    const generatedFileDigests = Object.fromEntries(
      names.map((name) => [name, hash(sources[name])]),
    );
    const args = {
      actionRepo: f.args.actionRepo,
      actionCommitSha: f.git("rev-parse", "HEAD"),
      generatedFileDigests,
      relatedTargetCodexProfile: relatedTargetCodexContextExtensionV1,
      relatedTargetProfile: relatedTargetContextExtensionV1,
    };
    expect(() =>
      verifyRelatedTargetGeneratedCapabilityDigests(args),
    ).not.toThrow();
    expect(() =>
      verifyRelatedTargetGeneratedCapabilityDigests({
        ...args,
        relatedTargetCodexProfile: {
          ...relatedTargetCodexContextExtensionV1,
          canonicalizerDigest: "a".repeat(64),
        },
      }),
    ).toThrow("related_target_release_codex_canonicalizer_mismatch");
    const constantsName = "review-related-target-capability-digests.ts";
    const forged = sources[constantsName].replace(
      generatedFileDigests[names[0]],
      "e".repeat(64),
    );
    expect(forged).not.toBe(sources[constantsName]);
    f.write(`${generatedDirectory}/${constantsName}`, forged);
    f.git("add", generatedDirectory);
    f.git("commit", "-qm", "fixture forged constants");
    expect(() =>
      verifyRelatedTargetGeneratedCapabilityDigests({
        ...args,
        actionCommitSha: f.git("rev-parse", "HEAD"),
        generatedFileDigests: {
          ...generatedFileDigests,
          [constantsName]: hash(forged),
        },
      }),
    ).toThrow("related_target_release_capability_digests_mismatch");
  });
  it("binds each lane to exact source digests and approved binary metadata", () => {
    const generated = {
      "provider-invocation-manifest-v2.ts": "1".repeat(64),
      "provider-invocation-manifest-v3.ts": "2".repeat(64),
      "review-ocr-related-context-rule.ts": "3".repeat(64),
      "review-codex-related-output-schema.ts": "4".repeat(64),
      "review-related-target-capability-digests.ts": "5".repeat(64),
      "schemas/review_related_target_context_issue_v1.schema.json": "6".repeat(
        64,
      ),
      "schemas/review_related_target_evidence_readback_v1.schema.json":
        "7".repeat(64),
    };
    const agents = [
      {
        agentKind: "codex",
        profileRef: "codex-qualified",
        binarySha256: "a".repeat(64),
        packageVersion: "0.147.0",
        capabilityContract: "codex-related-target.v1",
        capabilityDigest: generated["review-codex-related-output-schema.ts"],
        manifestVersion: 3,
        manifestExtensionId: relatedTargetCodexContextExtensionV1.extensionId,
        manifestCanonicalizerDigest:
          relatedTargetCodexContextExtensionV1.canonicalizerDigest,
      },
      {
        agentKind: "ocr",
        profileRef: "ocr-qualified",
        binarySha256: "b".repeat(64),
        packageVersion: "1.13.1-rr.7",
        capabilityContract: "ocr-related-target.v1",
        capabilityDigest: generated["review-ocr-related-context-rule.ts"],
        manifestVersion: 2,
        manifestExtensionId: relatedTargetContextExtensionV1.extensionId,
        manifestCanonicalizerDigest:
          relatedTargetContextExtensionV1.canonicalizerDigest,
      },
    ];
    const profile = { version: 2, agents };
    expect(bindRelatedTargetReleaseProfile(profile, agents, generated)).toEqual(
      profile,
    );
    const codexOnly = { version: 2, agents: [agents[0]] };
    const withoutOcr = Object.fromEntries(
      Object.entries(generated).filter(
        ([name]) =>
          name !== "provider-invocation-manifest-v2.ts" &&
          name !== "review-ocr-related-context-rule.ts",
      ),
    );
    expect(
      bindRelatedTargetReleaseProfile(codexOnly, agents, withoutOcr),
    ).toEqual(codexOnly);
    const ocrOnly = { version: 2, agents: [agents[1]] };
    const withoutCodex = Object.fromEntries(
      Object.entries(generated).filter(
        ([name]) =>
          name !== "provider-invocation-manifest-v3.ts" &&
          name !== "review-codex-related-output-schema.ts",
      ),
    );
    expect(
      bindRelatedTargetReleaseProfile(ocrOnly, agents, withoutCodex),
    ).toEqual(ocrOnly);
    expect(() =>
      bindRelatedTargetReleaseProfile(
        { ...profile, agents: [...agents].reverse() },
        agents,
        generated,
      ),
    ).toThrow();
    expect(() =>
      bindRelatedTargetReleaseProfile(
        {
          ...profile,
          agents: [{ ...agents[0], capabilityDigest: "e".repeat(64) }],
        },
        agents,
        generated,
      ),
    ).toThrow();
    expect(() =>
      bindRelatedTargetReleaseProfile(
        {
          ...profile,
          agents: [{ ...agents[0], binarySha256: "e".repeat(64) }],
        },
        agents,
        generated,
      ),
    ).toThrow();
    expect(() =>
      bindRelatedTargetReleaseProfile(profile, agents, {
        ...generated,
        "provider-invocation-manifest-v3.ts": undefined,
      }),
    ).toThrow();
  });
});
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "rr-related-attest-"));
  roots.push(root);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const write = (name: string, value: string) => {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, value);
  };
  git("init", "-q");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  const patchName = "0012-related-target-evidence.patch";
  const patch = "test native patch\n";
  const patchDigest = hash(patch);
  write(`tools/ocr/patches/${patchName}`, patch);
  write(
    "tools/ocr/build.sh",
    "#!/bin/sh\nTOOLCHAIN=go1.26.10\nUPSTREAM_COMMIT=8eb83340a487b1150af00701b94f01af97e4b4d6 # pinned\nRELEASE_VERSION=1.13.1-rr.7\n# TestRelatedTargetComparisonsRoundTrip\n",
  );
  chmodSync(join(root, "tools/ocr/build.sh"), 0o755);
  const manifest = [
    "upstream=alibaba/open-code-review",
    "upstream_commit=8eb83340a487b1150af00701b94f01af97e4b4d6",
    "patch_count=1",
    `patch_digest_sha256=${hash(`${patchDigest}  ${patchName}\n`)}`,
    "toolchain=go1.26.10",
    "go_version=go1.26.10",
    "outcome_schema_version=reviewrouter.ocr-outcome/v1",
    "release_version=1.13.1-rr.7",
    "build_flags=CGO_ENABLED=0 -trimpath -buildvcs=false -ldflags -X=main.Version=1.13.1-rr.7",
    "binary=opencodereview",
    `binary_sha256=${"d".repeat(64)}`,
    `patch_sha256.${patchName}=${patchDigest}`,
    "",
  ].join("\n");
  write(
    "tools/ocr/qualifications/related-target-context-v1.manifest",
    manifest,
  );
  git("add", "tools");
  git("commit", "-qm", "fixture");
  const args = {
    actionRepo: root,
    actionCommitSha: git("rev-parse", "HEAD"),
    relatedTargetProfile: relatedTargetContextExtensionV1,
    agentProfiles: [
      {
        profileRef: "ocr-related-target-v1",
        agentKind: "ocr",
        binarySha256: "d".repeat(64),
        packageVersion: "1.13.1-rr.7",
      },
    ],
    generatedFileDigests: {
      "provider-invocation-manifest-v2.ts": "a".repeat(64),
      "review-ocr-related-context-rule.ts": "b".repeat(64),
      "schemas/review_related_target_context_issue_v1.schema.json": "c".repeat(
        64,
      ),
      "schemas/review_related_target_evidence_readback_v1.schema.json":
        "d".repeat(64),
    },
  };
  return { args, git, write };
}

function mixedFixture() {
  const f = fixture();
  const generatedDirectory = "src/control-plane/generated/review-action-v2";
  const generatedNames = [
    "provider-invocation-manifest-v2.ts",
    "provider-invocation-manifest-v3.ts",
    "review-ocr-related-context-rule.ts",
    "review-codex-related-output-schema.ts",
    "review-related-target-capability-digests.ts",
    "schemas/review_related_target_context_issue_v1.schema.json",
    "schemas/review_related_target_evidence_readback_v1.schema.json",
  ];
  const generated = Object.fromEntries(
    generatedNames.map((name) => [
      name,
      readFileSync(
        join(
          process.cwd(),
          "packages/protocol-review-action-v2/src/generated",
          name,
        ),
        "utf8",
      ),
    ]),
  );
  for (const name of generatedNames)
    f.write(`${generatedDirectory}/${name}`, generated[name]);
  const generatedFileDigests = Object.fromEntries(
    generatedNames.map((name) => [name, hash(generated[name])]),
  );
  const sources = [
    "src/analysis/llm/prompt-builder.ts",
    "src/review-skills/review-skills.ts",
    "src/control-plane/generated/review-action-v2/review-skills-contract.ts",
    "__tests__/unit/review-skills/review-skills.test.ts",
    "src/providers/codex.ts",
    "src/providers/review-output.ts",
    "src/providers/prepared-invocation.ts",
    "src/types/index.ts",
    "src/review-orchestration/infrastructure/codex-review-invocation-adapter.ts",
    "src/review-orchestration/infrastructure/ocr-related-target-evidence.ts",
    "src/review-orchestration/infrastructure/production-t0-review-runner.ts",
    "src/review-orchestration/application/review-orchestration-ports.ts",
    "src/review-projection/domain/related-target-pairs.ts",
    "src/control-plane/review-agent-profiles.json",
    "src/codex-oauth/codex-cli.ts",
    "src/codex-oauth/account-gateway-reviewer-session.ts",
    "src/codex-oauth/gitlab-account-gateway-runtime.ts",
    "src/control-plane/approved-review-agent.ts",
    "__tests__/integration/codex-related-target-real-cli.test.ts",
    "__tests__/unit/providers/codex-related-target-output.test.ts",
    "__tests__/unit/review-orchestration/codex-related-target-adapter.test.ts",
    "__tests__/unit/review-projection/related-target-pairs.test.ts",
  ];
  const binarySha256 =
    "cb0a15567e9a60a5820d54b0f6ae86d504dc3805c1eab21a47f70e3eb7b73a40";
  const sourceLines = sources.map((path) => {
    const contents = path.includes("integration/codex-related-target")
      ? `REVIEWROUTER_CODEX_RELATED_REQUIRED prepareCodexCliBeforeAuthRead codex-skills-v1 ${binarySha256}\n`
      : `test fixture for ${path}\n`;
    f.write(path, contents);
    return `source_sha256.${path}=${hash(contents)}`;
  });
  const qualification = [
    "qualification_version=1",
    "capability=codex-related-target.v1",
    `extension_id=${relatedTargetCodexContextExtensionV1.extensionId}`,
    `canonicalizer_digest_sha256=${relatedTargetCodexContextExtensionV1.canonicalizerDigest}`,
    "schema_version=codex-related-review-output.v1",
    `schema_path=${generatedDirectory}/review-codex-related-output-schema.ts`,
    `schema_sha256=${generatedFileDigests["review-codex-related-output-schema.ts"]}`,
    `manifest_path=${generatedDirectory}/provider-invocation-manifest-v3.ts`,
    `manifest_sha256=${generatedFileDigests["provider-invocation-manifest-v3.ts"]}`,
    "upstream_package=@openai/codex@0.147.0-linux-x64",
    "archive_sha256=c969740cf8297e4c31905cd551efeb2c99af5080c12c236bdf825598b250139a",
    "binary_path_in_archive=package/vendor/x86_64-unknown-linux-musl/bin/codex",
    `binary_sha256=${binarySha256}`,
    "package_version=0.147.0",
    "profile_refs=codex-default,codex-skills-v1",
    ...sourceLines,
    "",
  ].join("\n");
  const qualificationPath =
    "tools/codex/qualifications/related-target-context-v1.manifest";
  f.write(qualificationPath, qualification);
  f.git("add", ".");
  f.git("commit", "-qm", "fixture mixed native qualification");
  return {
    ...f,
    qualificationPath,
    qualification,
    input: {
      ...f.args,
      actionCommitSha: f.git("rev-parse", "HEAD"),
      generatedFileDigests,
      relatedTargetCodexProfile: relatedTargetCodexContextExtensionV1,
      agentProfiles: [
        ...f.args.agentProfiles,
        {
          agentKind: "codex",
          profileRef: "codex-default",
          packageVersion: "0.147.0",
          binarySha256,
        },
        {
          agentKind: "codex",
          profileRef: "codex-skills-v1",
          packageVersion: "0.147.0",
          binarySha256,
        },
      ],
    },
  };
}
describe("related-target native release qualification", () => {
  it("qualifies mixed OCR/Codex only from a matching committed native and generated contract", () => {
    const f = mixedFixture();
    const result = verifyRelatedTargetReleaseProfile(f.input);
    expect(result).toMatchObject({
      version: 2,
      agents: [
        {
          agentKind: "codex",
          profileRef: "codex-default",
          capabilityDigest:
            f.input.generatedFileDigests[
              "review-codex-related-output-schema.ts"
            ],
        },
        {
          agentKind: "codex",
          profileRef: "codex-skills-v1",
          capabilityDigest:
            f.input.generatedFileDigests[
              "review-codex-related-output-schema.ts"
            ],
        },
        {
          agentKind: "ocr",
          profileRef: "ocr-related-target-v1",
          capabilityDigest:
            f.input.generatedFileDigests["review-ocr-related-context-rule.ts"],
        },
      ],
    });
    f.write("src/providers/codex.ts", "tampered after qualification\n");
    f.git("add", "src/providers/codex.ts");
    f.git("commit", "-qm", "fixture changed adapter");
    expect(() =>
      verifyRelatedTargetReleaseProfile({
        ...f.input,
        actionCommitSha: f.git("rev-parse", "HEAD"),
      }),
    ).toThrow("related_target_codex_release_not_attested");
  });
  it("qualifies Codex alone without OCR metadata or generated files", () => {
    const f = mixedFixture();
    f.git(
      "rm",
      "-q",
      "tools/ocr/qualifications/related-target-context-v1.manifest",
    );
    f.git("commit", "-qm", "fixture codex alone");
    const generatedFileDigests = { ...f.input.generatedFileDigests };
    delete generatedFileDigests["provider-invocation-manifest-v2.ts"];
    delete generatedFileDigests["review-ocr-related-context-rule.ts"];
    const result = verifyRelatedTargetReleaseProfile({
      ...f.input,
      relatedTargetProfile: undefined,
      generatedFileDigests,
      actionCommitSha: f.git("rev-parse", "HEAD"),
    });
    expect(result.agents.map((agent) => agent.profileRef)).toEqual([
      "codex-default",
      "codex-skills-v1",
    ]);
  });
  it("does not silently downgrade a malformed committed Codex qualification", () => {
    const f = mixedFixture();
    f.write(
      f.qualificationPath,
      f.qualification.replace(
        "profile_refs=codex-default,codex-skills-v1",
        "profile_refs=codex-skills-v1",
      ),
    );
    f.git("add", f.qualificationPath);
    f.git("commit", "-qm", "fixture wrong profile");
    expect(() =>
      verifyRelatedTargetReleaseProfile({
        ...f.input,
        actionCommitSha: f.git("rev-parse", "HEAD"),
      }),
    ).toThrow("related_target_codex_release_not_attested");
  });
  it("binds the committed build recipe, every patch, agent and generated contract", () => {
    const { args } = fixture();
    expect(verifyRelatedTargetReleaseProfile(args)).toEqual({
      ...relatedTargetContextExtensionV1,
      binarySha256: "d".repeat(64),
    });
    expect(() =>
      verifyRelatedTargetReleaseProfile({
        ...args,
        agentProfiles: [
          { ...args.agentProfiles[0], binarySha256: "e".repeat(64) },
        ],
      }),
    ).toThrow("related_target_release_not_attested");
    expect(() =>
      verifyRelatedTargetReleaseProfile({ ...args, generatedFileDigests: {} }),
    ).toThrow("related_target_release_generated_contract_missing");
  });
  it("rejects a modified patch even if a release manifest is retained", () => {
    const { args, git, write } = fixture();
    write("tools/ocr/patches/0012-related-target-evidence.patch", "changed\n");
    git("add", "tools");
    git("commit", "-qm", "change patch");
    expect(() =>
      verifyRelatedTargetReleaseProfile({
        ...args,
        actionCommitSha: git("rev-parse", "HEAD"),
      }),
    ).toThrow("related_target_release_not_attested");
  });
});
