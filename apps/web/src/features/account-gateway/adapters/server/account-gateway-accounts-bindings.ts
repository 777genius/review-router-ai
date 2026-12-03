import * as c from "@agent-teams/account-gateway/contracts";
import {
  bindWorkspaceAccount,
  changeOperatorWorkspaceAccountGrant,
  revokeWorkspaceAccountBinding,
  reconcileWorkspaceBindingFences,
  resolveWorkspaceAccountBinding,
  ProviderAccountError,
  type ScopedBindingFence,
  type SafeBindingTuple,
} from "@reviewrouter/features-provider-accounts";
import { z } from "zod";
import type {
  AccountsPage,
  AccountsResult,
  AccountView,
} from "../../application/account-views";
import {
  existing,
  mirrorRevision,
} from "./account-gateway-operation-schema";
import { accountGatewayWorkspaceOwnerRef } from "./account-gateway-operation-identity";
import { Denied, safeFailure } from "./account-gateway-operation-failure";
import type {
  AccountsAdapterDependencies,
  AccountsScope,
} from "./account-gateway-accounts-scope";

export function createAccountsBindings(
  input: AccountsAdapterDependencies,
  scope: AccountsScope,
) {
  const { gateway, accounts, bindingDependencies } = input;
  const {
    authorize,
    isOperatorAdmin,
    scoped,
    profiles,
    verified,
    synchronize,
    view,
    current,
  } = scope;
  async function deliverBindingFence(scope: {
    workspaceId: string;
    connectionId: string;
  }) {
    const binding = await accounts.findConnectionBinding(scope);
    if (!binding) return "remote_pending" as const;
    if (!binding.pendingFence)
      return binding.state === "revoked" &&
        binding.fenceAck?.policyRevision === binding.policyRevision
        ? ("remote_applied" as const)
        : ("remote_pending" as const);
    if (!input.fences) return "remote_pending" as const;
    const receipt = (operation: c.Operation, intent: ScopedBindingFence) => {
      const ack = c.acknowledgementOperation.parse(operation);
      return ack.state === "applied" && ack.operationRef === intent.operationId
        ? {
            state: "applied" as const,
            operationId: intent.operationId,
            policySubject: intent.policySubject,
            policyRevision: intent.policyRevision,
          }
        : { state: "unknown" as const };
    };
    const result = await reconcileWorkspaceBindingFences(
      { limit: 1 },
      {
        accounts: {
          listPendingBindingFences: async () => [binding],
          acknowledgeBindingFence: (intent) =>
            input.fences!.acknowledgeBindingFence(intent),
        },
        delivery: {
          submitFence: async (intent) =>
            receipt(
              await gateway.fence({
                operationId: intent.operationId,
                subjectRef: intent.policySubject,
                revision: intent.policyRevision,
              }),
              intent,
            ),
          readFenceOperation: async (intent) =>
            receipt(await gateway.operation(intent.operationId), intent),
        },
      },
    );
    return result.results[0]?.remoteFenceDelivery ?? "remote_pending";
  }
  async function list(
    context: string,
    cursor: string | null = null,
  ): Promise<AccountsResult<AccountsPage>> {
    try {
      const savedCursor =
        cursor === null ? undefined : c.reference.parse(cursor);
      const authority = await authorize(context);
      const client = scoped(context, authority);
      const catalogue = await profiles(client);
      const grantCursor = savedCursor?.startsWith("rrgrant_")
        ? savedCursor.slice(8)
        : undefined;
      const page = grantCursor
        ? { accounts: [], nextCursor: null }
        : await client.list({
            ownerRef: authority.owner,
            limit: 25,
            ...(savedCursor ? { cursor: savedCursor } : {}),
          });
      if (page.accounts.length > 25) throw new Denied();
      // Refuse the whole page on an unexpected owner; never project foreign metadata.
      for (const account of page.accounts)
        verified(account, authority, catalogue);
      const rows: AccountView[] = [];
      const operatorBindings = new Map<string, SafeBindingTuple>();
      for (const listed of page.accounts) {
        const prior = await accounts.findOwnedConnectionByGatewayRef({
          workspaceId: authority.workspaceId,
          gatewayAccountRef: listed.accountRef,
        });
        // Re-read after mirror capture; listing is discovery, never synchronization authority.
        const account = verified(
          await client.get(listed.accountRef),
          authority,
          catalogue,
        );
        if (
          account.accountRef !== listed.accountRef ||
          account.profileId !== listed.profileId ||
          account.metadataRevision < listed.metadataRevision ||
          (prior && prior.profileRef !== account.profileId)
        )
          throw new Denied();
        rows.push(
          await view(
            authority,
            account,
            await synchronize(authority, account, prior, null),
            catalogue,
          ),
        );
      }
      let nextCursor = page.nextCursor ?? null;
      const operatorWorkspaceId = bindingDependencies.operatorWorkspaceId;
      if (
        !nextCursor &&
        operatorWorkspaceId &&
        accounts.listOperatorGrantedBindings
      ) {
        const grants = await accounts.listOperatorGrantedBindings({
          workspaceId: authority.workspaceId,
          limit: 25,
          ...(grantCursor ? { afterBindingId: grantCursor } : {}),
        });
        if (grants.length > 25) throw new Denied();
        for (const grant of grants) {
          // Only explicit live bindings discover foreign metadata. Never list the
          // operator owner's accounts or expose its private owner/native identity.
          if (
            grant.connection.owner.kind !== "workspace" ||
            grant.connection.owner.workspaceId !== operatorWorkspaceId
          )
            throw new Denied();
          if (grant.connection.state !== "active") continue;
          let binding: SafeBindingTuple;
          try {
            binding = await resolveWorkspaceAccountBinding(
              {
                workspaceId: authority.workspaceId,
                bindingId: grant.binding.id,
                actor: authority.actor,
              },
              bindingDependencies,
            );
          } catch (error) {
            if (
              error instanceof ProviderAccountError &&
              ["binding_unavailable", "connection_unavailable"].includes(
                error.code,
              )
            )
              continue;
            throw error;
          }
          const operatorAuthority = {
            ...authority,
            workspaceId: operatorWorkspaceId,
            owner: accountGatewayWorkspaceOwnerRef(operatorWorkspaceId),
          };
          const account = verified(
            await client.get(grant.connection.gatewayAccountRef),
            operatorAuthority,
            catalogue,
          );
          if (
            account.accountRef !== grant.connection.gatewayAccountRef ||
            account.profileId !== grant.connection.profileRef
          )
            throw new Denied();
          const mirror = await synchronize(
            operatorAuthority,
            account,
            grant.connection,
            null,
          );
          // GET can discover owner disable while refreshing the safe mirror.
          if (mirror.state !== "active") continue;
          const projected = await view(authority, account, mirror, catalogue);
          if (
            projected.binding?.state === "active" &&
            !projected.binding.fencePending
          ) {
            rows.push(projected);
            operatorBindings.set(projected.connectionId, binding);
          }
        }
        if (grants.length === 25)
          nextCursor = `rrgrant_${grants[24]!.binding.id}`;
      }
      const canGrantOperatorUse = await isOperatorAdmin(authority);
      const enriched = input.limits
        ? await (await input.limits(context)).page(rows)
        : rows;
      const currentRows: AccountView[] = [];
      // Limits may await other owned accounts. Recheck each operator grant's
      // exact binding lifetime before releasing any of its private metadata.
      for (const row of enriched) {
        const original = operatorBindings.get(row.connectionId);
        if (original) {
          try {
            const current = await resolveWorkspaceAccountBinding(
              {
                workspaceId: authority.workspaceId,
                bindingId: original.bindingId,
                actor: authority.actor,
              },
              bindingDependencies,
            );
            if (JSON.stringify(current) !== JSON.stringify(original)) continue;
          } catch (error) {
            if (
              error instanceof ProviderAccountError &&
              ["binding_unavailable", "connection_unavailable"].includes(
                error.code,
              )
            )
              continue;
            throw error;
          }
        }
        currentRows.push(row);
      }
      await client.reauthorize();
      const displayed = input.metadata
        ? await (await input.metadata(context)).page(currentRows)
        : currentRows;
      return {
        status: "ok",
        value: {
          canGrantOperatorUse,
          accounts: displayed,
          profiles: catalogue,
          nextCursor,
        },
      };
    } catch (error) {
      return safeFailure(error);
    }
  }
  async function bind(
    context: string,
    raw: {
      connectionId: string;
      mirrorRevision: number;
      gatewayRevision: number;
      bindingRevision: number;
    },
  ): Promise<AccountsResult<{ label: string }>> {
    try {
      const intent = z
        .strictObject({
          ...existing,
          bindingRevision: z.number().int().min(0).max(2147483646),
        })
        .parse(raw);
      const authority = await authorize(context);
      const client = scoped(context, authority);
      const catalogue = await profiles(client);
      const owned = await accounts.findOwnedConnection({
        workspaceId: authority.workspaceId,
        connectionId: intent.connectionId,
      });
      if (!owned && bindingDependencies.operatorWorkspaceId) {
        const binding = await accounts.findConnectionBinding({
          workspaceId: authority.workspaceId,
          connectionId: intent.connectionId,
        });
        if (!binding || binding.revision !== intent.bindingRevision)
          throw new Denied();
        const selected = await resolveWorkspaceAccountBinding(
          {
            workspaceId: authority.workspaceId,
            bindingId: binding.id,
            actor: authority.actor,
          },
          bindingDependencies,
        );
        if (selected.bindingRevision !== intent.bindingRevision)
          return { status: "conflict" };
        const selection = await accounts.findBinding({
          workspaceId: authority.workspaceId,
          bindingId: binding.id,
        });
        if (!selection) throw new Denied();
        const operatorAuthority = {
          ...authority,
          workspaceId: bindingDependencies.operatorWorkspaceId,
          owner: accountGatewayWorkspaceOwnerRef(
            bindingDependencies.operatorWorkspaceId,
          ),
        };
        const account = verified(
          await client.get(selection.connection.gatewayAccountRef),
          operatorAuthority,
          catalogue,
        );
        if (
          account.accountRef !== selection.connection.gatewayAccountRef ||
          account.state !== "active" ||
          account.profileId !== selection.connection.profileRef
        )
          throw new Denied();
        if (
          account.metadataRevision !== intent.gatewayRevision ||
          selection.connection.metadataRevision !== intent.mirrorRevision
        )
          return { status: "conflict" };
        const live = await resolveWorkspaceAccountBinding(
          {
            workspaceId: authority.workspaceId,
            bindingId: binding.id,
            actor: authority.actor,
          },
          bindingDependencies,
        );
        if (
          live.bindingRevision !== selected.bindingRevision ||
          live.policyRevision !== selected.policyRevision
        )
          return { status: "conflict" };
        return { status: "ok", value: { label: account.displayName } };
      }
      const { prior, account } = await current(
        authority,
        intent.connectionId,
        catalogue,
        client,
      );
      if (
        prior.metadataRevision !== intent.mirrorRevision ||
        account.metadataRevision !== intent.gatewayRevision
      )
        return { status: "conflict" };
      if (account.state !== "active") throw new Denied();
      const mirror = await synchronize(authority, account, prior, null);
      const scope = {
        workspaceId: authority.workspaceId,
        connectionId: mirror.id,
      };
      let binding = await accounts.findConnectionBinding(scope);
      if ((binding?.revision ?? 0) !== intent.bindingRevision)
        return { status: "conflict" };
      if (binding?.pendingFence) throw new Denied();
      if (binding?.state !== "active")
        binding = await bindWorkspaceAccount(
          {
            ...scope,
            actor: authority.actor,
            expectedRevision: intent.bindingRevision,
          },
          bindingDependencies,
        );
      await resolveWorkspaceAccountBinding(
        {
          workspaceId: authority.workspaceId,
          bindingId: binding.id,
          actor: authority.actor,
        },
        bindingDependencies,
      );
      return { status: "ok", value: { label: account.displayName } };
    } catch (error) {
      return safeFailure(error);
    }
  }
  async function changeGrant(
    context: string,
    raw: {
      workspaceId: string;
      connectionId: string;
      expectedRevision: number;
      state: "active" | "revoked";
    },
  ): Promise<
    AccountsResult<{
      bindingId: string;
      revision: number;
      remoteFenceDelivery: "remote_pending" | "remote_applied" | "not_required";
    }>
  > {
    try {
      const intent = z
        .strictObject({
          workspaceId: c.reference,
          connectionId: c.reference,
          expectedRevision: z.number().int().min(0).max(2147483646),
          state: z.enum(["active", "revoked"]),
        })
        .parse(raw);
      const authority = await authorize(context);
      if (!(await isOperatorAdmin(authority))) throw new Denied();
      if (intent.state === "active") {
        // New authority requires a live owned account read. Revocation commits
        // local denial without waiting on Gateway availability or its catalogue.
        const client = scoped(context, authority);
        const { prior, account } = await current(
          authority,
          intent.connectionId,
          await profiles(client),
          client,
        );
        if (account.state !== "active") throw new Denied();
        await synchronize(authority, account, prior, null);
      }
      const binding = await changeOperatorWorkspaceAccountGrant(
        { ...intent, actor: authority.actor },
        bindingDependencies,
      );
      return {
        status: "ok",
        value: {
          bindingId: binding.id,
          revision: binding.revision,
          remoteFenceDelivery: binding.pendingFence
            ? await deliverBindingFence(intent)
            : "not_required",
        },
      };
    } catch (error) {
      return safeFailure(error);
    }
  }
  async function detach(
    context: string,
    raw: { connectionId: string; expectedRevision: number },
  ): Promise<
    AccountsResult<{ remoteFenceDelivery: "remote_pending" | "remote_applied" }>
  > {
    try {
      const intent = z
        .strictObject({
          connectionId: c.reference,
          expectedRevision: mirrorRevision,
        })
        .parse(raw);
      const authority = await authorize(context);
      await revokeWorkspaceAccountBinding(
        {
          ...intent,
          workspaceId: authority.workspaceId,
          actor: authority.actor,
        },
        bindingDependencies,
      );
      return {
        status: "ok",
        value: {
          remoteFenceDelivery: await deliverBindingFence({
            ...intent,
            workspaceId: authority.workspaceId,
          }),
        },
      };
    } catch (error) {
      return safeFailure(error);
    }
  }
  async function reconcileFence(
    context: string,
    raw: { workspaceId: string; connectionId: string },
  ): Promise<
    AccountsResult<{ remoteFenceDelivery: "remote_pending" | "remote_applied" }>
  > {
    try {
      const scope = z
        .strictObject({ workspaceId: c.reference, connectionId: c.reference })
        .parse(raw);
      const authority = await authorize(context);
      if (scope.workspaceId !== authority.workspaceId) {
        if (!(await isOperatorAdmin(authority))) throw new Denied();
        if (
          !(await accounts.findOwnedConnection({
            ...scope,
            workspaceId: authority.workspaceId,
          }))
        )
          throw new Denied();
      }
      const binding = await accounts.findConnectionBinding(scope);
      if (!binding) throw new Denied();
      if (!binding.pendingFence && !binding.fenceAck) throw new Denied();
      return {
        status: "ok",
        value: {
          remoteFenceDelivery: binding.pendingFence
            ? await deliverBindingFence(scope)
            : "remote_applied",
        },
      };
    } catch (error) {
      return safeFailure(error);
    }
  }
  return { list, bind, changeGrant, detach, reconcileFence };
}
