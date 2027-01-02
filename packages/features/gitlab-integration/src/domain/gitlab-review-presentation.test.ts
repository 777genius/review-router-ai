import { describe, expect, it } from "vitest";
import {
  gitLabReviewConfigurationState,
  presentGitLabReview,
} from "./gitlab-review-presentation";

describe("GitLab setup and dashboard presentation", () => {
  const gateway = { authMode: "codex_account_gateway" };
  const direct = { authMode: "provider_api" };
  const successWithoutGenerationProof = {
    url: "https://gitlab.example/a/b/-/merge_requests/4",
    confirmedAt: new Date(0),
    currentConfiguration: true,
  };
  const latestSuccess = {
    ...successWithoutGenerationProof,
    currentGeneration: true,
  };
  it.each([
    [undefined, true, "configuration_status_unavailable"],
    [null, undefined, "configuration_required"],
    ["resave_required", true, "configuration_resave_required"],
    [{ providers: [] }, true, "configuration_required"],
    [{ providers: [direct] }, true, "provider_incompatible"],
    [{ providers: [gateway, direct] }, true, "provider_incompatible"],
    [{ providers: [gateway] }, undefined, "configuration_status_unavailable"],
    [{ providers: [gateway] }, false, "account_unavailable"],
    [{ providers: [gateway, gateway] }, true, "publication_confirmed"],
  ] as const)(
    "applies configuration and account evidence before claiming a previous success is current (%s, %s)",
    (config, available, reason) => {
      const actual = presentGitLabReview({
        setupStatus: "active",
        configurationReady: gitLabReviewConfigurationState(config, available),
        latestSuccess,
      });
      expect(actual.reason).toBe(reason);
      expect(actual.latestSuccess).toBe(latestSuccess);
    },
  );
  it("distinguishes unavailable evidence, no evidence and a previous policy", () => {
    const input = { setupStatus: "active", configurationReady: true } as const;
    expect(presentGitLabReview(input).reason).toBe("awaiting_first_review");
    expect(
      presentGitLabReview({
        ...input,
        evidenceUnavailable: true,
        latestSuccess,
      }),
    ).toMatchObject({
      status: "ready",
      reason: "publication_evidence_unavailable",
      action: "open_merge_request",
      latestSuccess,
    });
    expect(
      presentGitLabReview({
        ...input,
        latestSuccess: { ...latestSuccess, currentConfiguration: false },
      }).reason,
    ).toBe("current_configuration_unverified");
  });
  it("keeps a superseded success visible without claiming the newer review is verified", () => {
    const historical = { ...latestSuccess, currentGeneration: false };
    expect(
      presentGitLabReview({
        setupStatus: "active",
        configurationReady: true,
        latestSuccess: historical,
        latestRun: {
          execution: "running",
          completion: null,
          updatedAt: new Date(1),
        },
      }),
    ).toMatchObject({
      status: "ready",
      reason: "latest_generation_unverified",
      latestSuccess: historical,
      latestRun: { execution: "running" },
    });
  });
  it("does not mark a success verified without generation proof", () => {
    expect(
      presentGitLabReview({
        setupStatus: "active",
        configurationReady: true,
        latestSuccess: successWithoutGenerationProof as typeof latestSuccess,
      }).status,
    ).not.toBe("verified");
  });
  it("gives runner recovery steps without claiming an active job is blocked", () => {
    const presentation = presentGitLabReview({
      setupStatus: "active",
      configurationReady: true,
    });
    expect(presentation.status).toBe("ready");
    expect(presentation.runnerHelp).toContain(
      "If the review job stays pending",
    );
    expect(presentation.runnerHelp).toContain("online, unpaused");
    expect(presentation.runnerHelp).toContain("protected review branch");
    expect(
      presentGitLabReview({
        setupStatus: "active",
        configurationReady: true,
        latestSuccess,
      }).runnerHelp,
    ).toBe(presentation.runnerHelp);
    expect(
      presentGitLabReview({ setupStatus: "paused" }).runnerHelp,
    ).toBeUndefined();
  });
  it.each(["needs_attention", "paused", "pending", "unknown"] as const)(
    "keeps %s ahead of model and result",
    (setupStatus) => {
      expect(
        presentGitLabReview({
          setupStatus,
          configurationReady: false,
          latestSuccess,
        }).status,
      ).toBe(setupStatus);
    },
  );
});
