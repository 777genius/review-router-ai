import { describe, expect, it } from "vitest";
import {
  dashboardClientNavigationHref,
  dashboardPath,
  dashboardSectionHref,
  resolveDashboardSection,
} from "./dashboard-section";

describe("dashboard section routing", () => {
  it("adds Statistics without changing the default section", () => {
    expect(resolveDashboardSection({})).toBe("repositories");
    expect(resolveDashboardSection({ section: "statistics" })).toBe(
      "statistics",
    );
    expect(resolveDashboardSection({ section: "skills" })).toBe("skills");
    expect(resolveDashboardSection({ section: "other" })).toBe("other");
    expect(resolveDashboardSection({ section: "pull-requests" })).toBe(
      "pull-requests",
    );
    expect(dashboardSectionHref("pull-requests", "acme")).toBe(
      "/dashboard?section=pull-requests&workspace=acme#dashboard-section-content",
    );
    expect(dashboardSectionHref("statistics", "acme")).toBe(
      "/dashboard?section=statistics&workspace=acme#dashboard-section-content",
    );
  });
  it("links Context tools with the workspace id required by its admin API", () => {
    expect(dashboardSectionHref("context-tools", "acme", "workspace-id")).toBe(
      "/dashboard/context-tools?workspaceId=workspace-id&workspace=acme#dashboard-section-content",
    );
  });

  it("sends Setup to its own page while keeping the workspace query", () => {
    expect(dashboardSectionHref("setup", "acme")).toBe(
      "/dashboard/setup?workspace=acme#dashboard-section-content",
    );
    expect(dashboardPath({ section: "setup", workspace: "acme" })).toBe(
      "/dashboard/setup?workspace=acme",
    );
  });

  it("keeps other sections on the main dashboard query", () => {
    expect(dashboardSectionHref("repositories", "acme")).toBe(
      "/dashboard?section=repositories&workspace=acme#dashboard-section-content",
    );
    expect(
      dashboardPath({
        section: "policy",
        workspace: "acme",
        notice: "review_config_saved",
      }),
    ).toBe(
      "/dashboard?section=policy&workspace=acme&notice=review_config_saved",
    );
  });

  it("removes the content fragment from persistent client navigation", () => {
    expect(
      dashboardClientNavigationHref(dashboardSectionHref("policy", "acme")),
    ).toBe("/dashboard?section=policy&workspace=acme");
    expect(dashboardClientNavigationHref("/dashboard?section=memory")).toBe(
      "/dashboard?section=memory",
    );
  });

  it("redirects legacy section=setup links without dropping notices", () => {
    expect(
      dashboardPath({
        section: "setup",
        workspace: "acme",
        notice: "org_ruleset_queued",
      }),
    ).toBe("/dashboard/setup?workspace=acme&notice=org_ruleset_queued");
  });

  it("resolves org-ruleset notices to Repositories", () => {
    expect(resolveDashboardSection({ notice: "org_ruleset_queued" })).toBe(
      "repositories",
    );
  });
});
