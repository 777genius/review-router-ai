import type { AccountSourceProvider } from "../../../source-connections/public";

export const providerLabels: Readonly<Record<AccountSourceProvider, string>> = {
  github: "GitHub",
  gitlab: "GitLab",
};
