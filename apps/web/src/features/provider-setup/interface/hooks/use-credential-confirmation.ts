"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ProviderSecretScope } from "@reviewrouter/features-provider-setup";
import {
  getProviderAuthModeMetadata,
  type ProviderAuthMode,
} from "@reviewrouter/features-review-providers";
import { providerSetupConfirmedEvent } from "../../../repository/public";
import {
  confirmProviderSecretSetup,
  providerSetupQueryKeys,
  type ProviderSecretStatus,
} from "../../adapters/outbound-http/provider-setup-api";
import type { DeliveryRepository } from "../../application/credential-delivery-model";
import {
  type VerificationFallbackError,
  isVerificationFallbackError,
} from "../../application/credential-delivery-errors";

/**
 * Confirms a credential of the repository and tells the setup progress about
 * it. Verified mode reads GitHub secret metadata; manual mode records the
 * user's confirmation when GitHub cannot be read.
 */
export function useCredentialConfirmation(
  input: DeliveryRepository & Readonly<{ authMode: ProviderAuthMode }>,
) {
  const queryClient = useQueryClient();
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [verificationError, setVerificationError] =
    useState<VerificationFallbackError | null>(null);
  const [confirmed, setConfirmed] = useState<"verified" | "manual" | null>(
    null,
  );
  const rotating = input.authMode === "codex_subscription_oauth_rotating";
  const mounted = useRef(false);
  const requestVersion = useRef(0);
  const inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    inFlight.current = false;
    return () => {
      mounted.current = false;
      requestVersion.current += 1;
    };
  }, [input.workspaceId, input.repositoryId, input.authMode]);

  const clearVerifiedConfirmation = useCallback(() => {
    // An older read must not clear a confirmation still finishing its refresh.
    if (inFlight.current) return;
    setConfirmed((value) => (value === "verified" ? null : value));
  }, []);

  async function confirm(input2: {
    readonly secretScope: ProviderSecretScope;
    readonly mode: "verified" | "manual";
  }): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    const version = ++requestVersion.current;
    const current = () => mounted.current && requestVersion.current === version;
    const statusKey = providerSetupQueryKeys.secretStatus(
      input.workspaceId,
      input.repositoryId,
      input.authMode,
    );
    let statusRefreshed = false;
    const formData = new FormData();
    formData.set("workspaceId", input.workspaceId);
    formData.set("repositoryId", input.repositoryId);
    formData.set(
      "providerKind",
      getProviderAuthModeMetadata(input.authMode).providerKind,
    );
    formData.set("authMode", input.authMode);
    formData.set("secretScope", input2.secretScope);
    formData.set("confirmationMode", input2.mode);
    setSubmitError(null);
    setConfirmed(null);
    setSubmitting(true);
    try {
      if (!rotating) {
        await queryClient.cancelQueries({ queryKey: statusKey, exact: true });
        if (!current()) return false;
        // A read started before this explicit check must not restore its result.
        queryClient.setQueryData<ProviderSecretStatus>(statusKey, "unknown");
      }
      const { params } = await confirmProviderSecretSetup(formData);
      if (!current()) return false;
      if (
        !rotating &&
        input2.mode === "verified" &&
        isVerificationFallbackError(params.error)
      ) {
        setVerificationError(params.error);
        return false;
      }
      if (params.error) {
        setSubmitError(params.error);
        return false;
      }
      setVerificationError(null);
      setConfirmed(input2.mode);
      await queryClient.invalidateQueries({
        queryKey: statusKey,
        exact: true,
      });
      statusRefreshed = true;
      if (!current()) return false;
      window.dispatchEvent(
        providerSetupConfirmedEvent({
          repositoryId: input.repositoryId,
          repositoryFullName: input.repositoryFullName,
          providerKind: getProviderAuthModeMetadata(input.authMode)
            .providerKind,
          authMode: input.authMode,
        }),
      );
      return true;
    } catch {
      if (current())
        setSubmitError(
          rotating
            ? "codex_setup_confirmation_outcome_unknown"
            : "dashboard_action_stale",
        );
      return false;
    } finally {
      if (!rotating && !statusRefreshed && current()) {
        // A failed check can still reveal changed GitHub metadata. Re-read it
        // without replacing the explicit result or repeating the mutation.
        try {
          await queryClient.invalidateQueries({
            queryKey: statusKey,
            exact: true,
          });
        } catch {
          // Keep the operation's error visible if the metadata refresh fails.
        }
      }
      if (current()) {
        inFlight.current = false;
        setSubmitting(false);
      } else {
        // The server may have completed after the dialog closed. A later open
        // must re-read this target without publishing an event into the new UI.
        await queryClient.invalidateQueries({
          queryKey: statusKey,
          exact: true,
          refetchType: "none",
        });
      }
    }
  }

  return {
    confirm,
    submitting,
    submitError,
    verificationError,
    confirmed,
    clearVerifiedConfirmation,
    resetVerification: () => {
      setVerificationError(null);
      setSubmitError(null);
      setConfirmed(null);
    },
  };
}
