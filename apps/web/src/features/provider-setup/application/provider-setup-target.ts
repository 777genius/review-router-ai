import type { ProviderSecretSetupGuidance } from "@reviewrouter/features-provider-setup";
import type { ProviderAuthMode } from "@reviewrouter/features-review-providers";
import type {
  ProviderCredentialKind,
  UserCiSecretAuthMode,
} from "@reviewrouter/features-review-config/workspace-provider-profile";
import type { OrganizationSecretPolicy } from "./credential-delivery-model";

/** Server-rendered facts of one repository the dialog may need offline. */
export type ProviderSetupRepositoryContext = Readonly<{
  id: string;
  fullName: string;
  visibility: string;
  provider?: "github" | "gitlab";
  /** Write access, needed to add or confirm its credentials. */
  canManageCredentials: boolean;
  /** The provider it reviews with now; null when none applies. */
  effective: Readonly<{
    authMode: ProviderAuthMode;
    credentialKind: ProviderCredentialKind;
  }> | null;
  secretGuidance: Readonly<
    Partial<Record<UserCiSecretAuthMode, ProviderSecretSetupGuidance>>
  > | null;
  organizationLogin: string | null;
  organizationSecretPolicy: OrganizationSecretPolicy | null;
  rotatingEnabled: boolean;
}>;

export type ProviderSetupDialogTarget =
  | Readonly<{ kind: "workspace" }>
  | Readonly<{ kind: "repository"; repository: ProviderSetupRepositoryContext }>
  | Readonly<{
      kind: "repositories";
      repositories: readonly Readonly<{ id: string; fullName: string }>[];
    }>;

export function repositoryIds(
  target: ProviderSetupDialogTarget,
): readonly string[] {
  return target.kind === "workspace"
    ? []
    : target.kind === "repository"
      ? [target.repository.id]
      : target.repositories.map((repository) => repository.id);
}
