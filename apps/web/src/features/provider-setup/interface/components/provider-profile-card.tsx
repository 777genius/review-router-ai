"use client";

import { Badge, RadioCard } from "@reviewrouter/ui";
import { ProviderAuthLogoFrame } from "../../../provider-catalog/ui";
import {
  repositoryCountLabel,
  type ProviderProfileOption,
} from "../../application/provider-setup-model";
import { sourceTitle } from "../../application/provider-credential-source";

export function ProfileCard({
  option,
  inUse,
  bulk,
  total,
  disabledReason,
}: {
  readonly option: ProviderProfileOption;
  readonly inUse: boolean;
  readonly bulk: boolean;
  readonly total: number;
  readonly disabledReason: string | undefined;
}): React.ReactElement {
  return (
    <RadioCard
      value={option.id}
      icon={
        <ProviderAuthLogoFrame
          authMode={option.authMode}
          providerId={option.providerId}
        />
      }
      title={option.label}
      description={
        bulk && option.refusedRepositoryCount > 0
          ? `${sourceTitle(option.credentialKind, option.authMode)} · ${option.model}. Not allowed in ${option.refusedRepositoryCount} of ${repositoryCountLabel(total)}.`
          : `${sourceTitle(option.credentialKind, option.authMode)} · ${option.model}`
      }
      meta={
        <>
          {option.isDefault ? (
            <Badge tone="accent" size="xs">
              Default
            </Badge>
          ) : null}
          {inUse && !option.isDefault ? (
            <Badge tone="success" size="xs">
              In use
            </Badge>
          ) : null}
        </>
      }
      disabled={!option.decision.allowed}
      disabledReason={disabledReason}
    />
  );
}
