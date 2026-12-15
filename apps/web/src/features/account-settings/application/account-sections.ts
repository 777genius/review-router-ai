export type AccountSectionId = "account" | "security" | "repositories";

export type AccountSection = {
  readonly section: AccountSectionId;
  readonly label: string;
  readonly description: string;
  readonly href: string;
};

const accountSection: AccountSection = {
  section: "account",
  label: "Account",
  description: "Who you are and a summary of your sign-in and sources.",
  href: "/account",
};

const securitySection: AccountSection = {
  section: "security",
  label: "Sign-in & security",
  description: "Linked accounts, credentials and signed-in devices.",
  href: "/account/security",
};

const repositoriesSection: AccountSection = {
  section: "repositories",
  label: "Repositories",
  description: "GitHub and GitLab connections and when they last synced.",
  href: "/account/repositories",
};

/** Sign-in settings exist only where a shared Identity manages the sign-in. */
export function accountSections(options: {
  readonly identityManaged: boolean;
}): readonly AccountSection[] {
  return options.identityManaged
    ? [accountSection, securitySection, repositoriesSection]
    : [accountSection, repositoriesSection];
}

export function resolveAccountSection(pathname: string): AccountSectionId {
  if (pathname.startsWith("/account/security")) return "security";
  if (pathname.startsWith("/account/repositories")) return "repositories";
  return "account";
}
