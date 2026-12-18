import { type ButtonProps } from "@reviewrouter/ui";
import { LoadingLinkButton } from "../../../site-chrome/ui";
import { SourceProviderLabel } from "../../../provider-catalog/ui";

export const gitLabConnectHref = "/account/repositories";

export function GitLabConnectButton({
  label = "Connect GitLab",
  size = "md",
  variant = "outline",
  className = "",
  labelClassName,
}: {
  readonly label?: string;
  readonly size?: ButtonProps["size"];
  readonly variant?: ButtonProps["variant"];
  readonly className?: string;
  readonly labelClassName?: string;
}): React.ReactElement {
  return (
    <LoadingLinkButton
      href={gitLabConnectHref}
      size={size}
      variant={variant}
      className={className}
      pendingLabel="Opening GitLab setup..."
    >
      <SourceProviderLabel
        provider="gitlab"
        label={label}
        {...(labelClassName === undefined
          ? {}
          : { className: labelClassName })}
      />
    </LoadingLinkButton>
  );
}
