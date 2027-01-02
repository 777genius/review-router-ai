import { LinkButton, type ButtonProps } from "@reviewrouter/ui";
import { SourceProviderLabel } from "../../../provider-catalog/ui";

export const gitLabConnectHref = "/account/repositories?source=gitlab";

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
    <LinkButton
      href={gitLabConnectHref}
      size={size}
      variant={variant}
      className={className}
    >
      <SourceProviderLabel
        provider="gitlab"
        label={label}
        {...(labelClassName === undefined ? {} : { className: labelClassName })}
      />
    </LinkButton>
  );
}
