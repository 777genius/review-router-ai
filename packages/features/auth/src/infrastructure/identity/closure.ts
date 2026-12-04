import {
  ClosureReceiptOutcome,
  type ClosureParticipantReference,
} from "@agent-teams/identity-contracts";
import {
  CentralClosureFailure,
  centralClosurePageLimit,
  type CentralClosureAuthorityPort,
  type CentralClosurePage,
  type CentralClosureReference,
} from "../../central-session.ts";
import {
  copyCredential,
  IdentityIntegrationFailure,
  type IdentityConnectionConfiguration,
  type IdentityCredential,
} from "./configuration.ts";
import { IdentityHttp } from "./http.ts";
import { accountIdPattern, decodeClosure, encodeClosure } from "./wire.ts";

export interface IdentityClosureConfiguration extends IdentityConnectionConfiguration {
  readonly terminalCredential: IdentityCredential;
}

export class IdentityClosureAuthority implements CentralClosureAuthorityPort {
  readonly authorityId: string;
  readonly authorityIncarnation: string;
  private readonly config: IdentityConnectionConfiguration;
  private readonly credential: IdentityCredential;
  private readonly http: IdentityHttp;

  constructor(config: IdentityClosureConfiguration) {
    this.authorityId = config.authorityId;
    this.authorityIncarnation = config.authorityIncarnation;
    this.config = Object.freeze({ ...config });
    this.credential = copyCredential(config.terminalCredential);
    this.http = new IdentityHttp(config);
  }

  private async call<T>(
    operation: (token: string, signal: AbortSignal) => Promise<T>,
    signal: AbortSignal,
  ): Promise<T> {
    try {
      return await this.http.run(
        async (active) =>
          operation(
            await this.http.credential(
              this.credential,
              "identity.closure:participate",
              active,
            ),
            active,
          ),
        signal,
      );
    } catch (error) {
      throw new CentralClosureFailure(
        error instanceof IdentityIntegrationFailure && error.reason === "denied"
          ? "denied"
          : error instanceof IdentityIntegrationFailure &&
              error.reason === "invalid-evidence"
            ? "invalid-evidence"
            : "unavailable",
      );
    }
  }

  private page(value: {
    participants: readonly ClosureParticipantReference[];
    nextAfterAccountId: string;
  }): CentralClosurePage {
    if (
      value.participants.length > centralClosurePageLimit ||
      (value.nextAfterAccountId !== "" &&
        !accountIdPattern.test(value.nextAfterAccountId))
    )
      throw new CentralClosureFailure("invalid-evidence");
    try {
      if (value.participants.length > centralClosurePageLimit)
        throw new CentralClosureFailure("invalid-evidence");
      const participants = value.participants.map((item) =>
        decodeClosure(item, this.config),
      );
      for (let index = 1; index < participants.length; index += 1) {
        const previous = participants[index - 1];
        const current = participants[index];
        if (
          previous === undefined ||
          current === undefined ||
          previous.accountId >= current.accountId
        )
          throw new CentralClosureFailure("invalid-evidence");
      }
      const expectedCursor =
        participants.length === centralClosurePageLimit
          ? (participants.at(-1)?.accountId ?? "")
          : "";
      if (value.nextAfterAccountId !== expectedCursor)
        throw new CentralClosureFailure("invalid-evidence");
      return { participants, nextAfterAccountId: expectedCursor };
    } catch {
      throw new CentralClosureFailure("invalid-evidence");
    }
  }

  async listPending(
    afterAccountId: string,
    signal: AbortSignal,
  ): Promise<CentralClosurePage> {
    if (afterAccountId !== "" && !accountIdPattern.test(afterAccountId))
      throw new CentralClosureFailure("invalid-evidence");
    return this.page(
      await this.call(
        (token, active) =>
          this.http.closure.listPendingClosures(
            { limit: centralClosurePageLimit, afterAccountId },
            { signal: active, headers: { authorization: "Bearer " + token } },
          ),
        signal,
      ),
    );
  }

  async listRepairRequired(
    afterAccountId: string,
    signal: AbortSignal,
  ): Promise<CentralClosurePage> {
    if (afterAccountId !== "" && !accountIdPattern.test(afterAccountId))
      throw new CentralClosureFailure("invalid-evidence");
    return this.page(
      await this.call(
        (token, active) =>
          this.http.closure.listRepairRequiredClosures(
            { limit: centralClosurePageLimit, afterAccountId },
            { signal: active, headers: { authorization: "Bearer " + token } },
          ),
        signal,
      ),
    );
  }

  async reportRepairRequired(
    reference: CentralClosureReference,
    signal: AbortSignal,
  ): Promise<void> {
    let participant;
    try {
      participant = encodeClosure(reference, this.config);
    } catch {
      throw new CentralClosureFailure("invalid-evidence");
    }
    const response = await this.call(
      (token, active) =>
        this.http.closure.reportClosure(
          { participant, outcome: ClosureReceiptOutcome.REPAIR_REQUIRED },
          { signal: active, headers: { authorization: "Bearer " + token } },
        ),
      signal,
    );
    if (response.accepted !== true)
      throw new CentralClosureFailure("invalid-evidence");
  }

  close(): Promise<void> {
    return this.http.close();
  }
}

export const createIdentityClosureAuthority = (
  config: IdentityClosureConfiguration,
): IdentityClosureAuthority => new IdentityClosureAuthority(config);
