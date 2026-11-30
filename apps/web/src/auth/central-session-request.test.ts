import { describe, expect, it, vi } from "vitest";
import type {
  CentralSessionAuthorityPort,
  CentralSessionRead,
  CentralSessionStorePort,
  CentralSessionTransactionPort,
} from "@reviewrouter/features-auth/central-session";
import { CentralSessionRequest } from "./central-session-request";

describe("central session request read freshness", () => {
  it("does not reuse a previously read session after a later adapter read misses", async () => {
    const tokenDigest = "a".repeat(64);
    const now = Date.now();
    const facts: CentralSessionRead = {
      session: {
        authorityId: "identity-test",
        authorityIncarnation: "identity-test-v1",
        accountId: "account-1",
        accountRevision: 1n,
        securityEpoch: 1n,
        attachmentGeneration: 1n,
        authoritySessionId: "authority-session-1",
        authenticatedAt: new Date(now - 1_000),
        admissionExpiresAt: new Date(now + 60_000),
        sessionDeadline: new Date(now + 30_000),
        sessionId: "local-session-1",
        tokenDigest,
        userId: "local-user-1",
        bindingId: "binding-1",
        bindingRevision: 1n,
        createdAt: new Date(now - 1_000),
        expiresAt: new Date(now + 30_000),
        revokedAt: null,
      },
      user: {
        userId: "local-user-1",
        primaryEmail: null,
        avatarUrl: null,
      },
    };
    const reads: (CentralSessionRead | null)[] = [facts, null];
    const transaction: CentralSessionTransactionPort = {
      findSession: vi.fn(async () => reads.shift() ?? null),
      revokeSession: vi.fn(async () => undefined),
    };
    const store = {
      withSession: vi.fn(
        async (
          work: (value: CentralSessionTransactionPort) => Promise<boolean>,
        ) => work(transaction),
      ),
    } as unknown as CentralSessionStorePort;
    const authority = {
      resolve: vi.fn(async () => {
        throw new Error("not_used");
      }),
      use: vi.fn(() => ({ valid: () => true })),
      forget: vi.fn(),
    } as unknown as CentralSessionAuthorityPort;
    const owner = new CentralSessionRequest(
      store,
      authority,
      "existing-bound",
      "http://127.0.0.1:18184/dashboard",
      "rr-central-session",
      async () => undefined,
    );

    await expect(owner.readSession(tokenDigest)).resolves.toEqual(facts);
    await expect(owner.readSession(tokenDigest)).resolves.toBeNull();
    await expect(owner.finish(true)).resolves.toBe(true);

    expect(authority.forget).toHaveBeenCalledWith(tokenDigest);
    expect(owner.authenticatedRead()).toBeNull();
    expect(() => owner.presentedSessionExpiry()).toThrow(
      "stale-admission",
    );
  });
});
