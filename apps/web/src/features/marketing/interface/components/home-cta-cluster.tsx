import {
  GitHubAppInstallPermissionDialog,
  GitLabConnectButton,
} from "../../../source-connections/ui";
import { GitLabSignInButton } from "../../../auth/ui";
import { LoadingLinkButton } from "../../../site-chrome/ui";
import { SourceProviderLabel } from "../../../provider-catalog/ui";

export type HomeCtaClusterProps = {
  appInstallUrl: string | null;
  hasConnectedApp: boolean;
  /** Signed-out visitors sign in with GitLab and land on the dashboard. */
  signedIn: boolean;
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
  signedIn,
  githubHref,
  githubLabel,
  size = "lg",
  className = "",
  ctaClassName = "home-install-cta",
  labelClassName = "relative z-10 inline-flex items-center gap-2",
}: HomeCtaClusterProps): React.ReactElement {
  return (
    <div className={`flex flex-wrap items-center gap-3 ${className}`}>
      <span
        className="contents"
        data-analytics-cta={!hasConnectedApp ? "install_github_app" : undefined}
      >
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
      </span>
      <span className="contents" data-analytics-cta="connect_gitlab">
        {signedIn ? (
          <GitLabConnectButton
            size={size}
            variant="solid"
            className={`${ctaClassName} home-install-cta--gitlab`}
            labelClassName={labelClassName}
          />
        ) : (
          <GitLabSignInButton
            callbackUrl="/dashboard"
            size={size}
            variant="solid"
            className={`${ctaClassName} home-install-cta--gitlab`}
          >
            <SourceProviderLabel
              provider="gitlab"
              label="Connect GitLab"
              className={labelClassName}
            />
          </GitLabSignInButton>
        )}
      </span>
    </div>
  );
}
