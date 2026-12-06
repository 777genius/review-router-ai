import { dashboardErrorText } from "../../dashboard-mutations/public";

export type ReviewConfigActionParams = Record<string, string>;

export type ReviewConfigActionResult = {
  readonly params: ReviewConfigActionParams;
};

export type ReviewConfigActionToast = {
  readonly key: number;
  readonly tone: "success" | "warning" | "danger" | "accent";
  readonly title: string;
  readonly body: string;
};

export function reviewConfigActionToast(
  params: ReviewConfigActionParams,
): Omit<ReviewConfigActionToast, "key"> {
  if (params.error) {
    return {
      tone: "danger",
      title: "Action needs attention",
      body: dashboardErrorText(params.error),
    };
  }

  switch (params.notice) {
    case "review_config_saved":
      return {
        tone: "success",
        title: "Review settings saved",
        body: "Workspace review settings were saved. Future review runs use them.",
      };
    case "repository_review_config_saved":
      return {
        tone: "success",
        title: "Review settings saved",
        body: params.repository
          ? `Review settings were saved for ${params.repository}.`
          : "Repository review settings were saved.",
      };
    case "repository_review_config_cleared":
      return {
        tone: "success",
        title: "Review settings saved",
        body: params.repository
          ? `${params.repository} now uses the workspace review settings.`
          : "Repository overrides were removed.",
      };
    default:
      return {
        tone: "success",
        title: "Action complete",
        body: "Dashboard settings were saved.",
      };
  }
}
