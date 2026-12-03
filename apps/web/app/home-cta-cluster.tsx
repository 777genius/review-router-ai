import { GitHubAppInstallPermissionDialog } from "../src/features/source-connections/interface/components/github-app-install-permission-dialog";
import { GitLabBetaConnectButton } from "../src/features/source-connections/interface/components/gitlab-beta-connect-button";
import { LoadingLinkButton } from "../src/features/site-chrome/interface/components/loading-link-button";
import { SourceProviderLabel } from "../src/features/provider-catalog/interface/components/source-provider-logo";

export type HomeCtaClusterProps = {
  appInstallUrl: string | null;
  hasConnectedApp: boolean;
  githubHref: string;
  githubLabel: string;
  size?: "md" | "lg";
  className?: string;
  ctaClassName?: string;
  labelClassName?: string;
};

export function HomeCtaCluster({
  appInstallUrl,
  hasConnectedApp,
  githubHref,
  githubLabel,
  size = "lg",
  className = "",
  ctaClassName = "home-install-cta",
  labelClassName = "relative z-10 inline-flex items-center gap-2",
}: HomeCtaClusterProps): React.ReactElement {
  return (
    <div className={`flex flex-wrap items-center gap-3 ${className}`}>
      {!hasConnectedApp && appInstallUrl ? (
        <GitHubAppInstallPermissionDialog
          href={appInstallUrl}
          size={size}
          className={ctaClassName}
        >
          <SourceProviderLabel
            provider="github"
            label={githubLabel}
            className={labelClassName}
          />
        </GitHubAppInstallPermissionDialog>
      ) : (
        <LoadingLinkButton
          href={githubHref}
          size={size}
          className={ctaClassName}
          pendingLabel={
            hasConnectedApp ? "Opening dashboard..." : "Opening setup..."
          }
        >
          <SourceProviderLabel
            provider="github"
            label={githubLabel}
            className={labelClassName}
          />
        </LoadingLinkButton>
      )}
      <GitLabBetaConnectButton
        size={size}
        variant="solid"
        className={`${ctaClassName} home-install-cta--gitlab`}
        labelClassName={labelClassName}
      />
    </div>
  );
}
