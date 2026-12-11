import { describe, expect, it, vi } from "vitest";
import {
  CentralSessionFailure,
  type CentralAdmissionFacts,
  type CentralSessionAuthorityPort,
  type CentralSessionRead,
  type CentralSessionStorePort,
  type CentralSessionTransactionPort,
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
      prepare: vi.fn(async () => {
        expect(store.withSession).not.toHaveBeenCalled();
      }),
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
    expect(authority.prepare).toHaveBeenCalledExactlyOnceWith(tokenDigest);
    expect(owner.authenticatedRead()).toBeNull();
    expect(() => owner.presentedSessionExpiry()).toThrow("stale-admission");
  });

  it("lets the locked store decide automatic admission and keeps its closed failure class", async () => {
    const hasBinding = vi.fn(async () => false);
    const withLogin = vi.fn(async () => {
      throw new CentralSessionFailure("repair-required");
    });
    const store: CentralSessionStorePort = {
      hasBinding,
      withLogin,
      withSession: vi.fn(),
      recordClosureFence: vi.fn(),
    };
    const authority = {
      resolve: vi.fn(),
      use: vi.fn(),
      forget: vi.fn(),
    } as unknown as CentralSessionAuthorityPort;
    const owner = new CentralSessionRequest(
      store,
      authority,
      "automatic",
      "https://reviewrouter.example/dashboard",
      "rr-session",
      async () => undefined,
    );
    const facts = { accountId: "account-1" } as CentralAdmissionFacts;
    await expect(
      owner.admit({ facts, valid: () => true, reserve: vi.fn() }),
    ).rejects.toMatchObject({ reason: "repair-required" });
    expect(owner.failureReason()).toBe("repair-required");
    expect(withLogin).toHaveBeenCalledExactlyOnceWith(
      facts,
      "automatic",
      expect.any(Function),
    );
    expect(hasBinding).not.toHaveBeenCalled();
    await expect(owner.finish(false)).rejects.toMatchObject({
      reason: "repair-required",
    });
  });

  it("does not open SQL when remote status preflight fails", async () => {
    const withSession = vi.fn();
    const authority: CentralSessionAuthorityPort = {
      resolve: async () => {
        throw new Error("unused");
      },
      prepare: async () => {
        throw new Error("identity_unavailable");
      },
      use: () => undefined,
      forget: () => undefined,
    };
    const store: CentralSessionStorePort = {
      hasBinding: async () => false,
      withLogin: async () => false,
      withSession,
      recordClosureFence: async () => ({ recordedAt: new Date() }),
    };
    const owner = new CentralSessionRequest(
      store,
      authority,
      "existing-bound",
      "https://reviewrouter.example/dashboard",
      "rr-session",
      async () => undefined,
    );
    await expect(owner.readSession("b".repeat(64))).rejects.toThrow(
      "identity_unavailable",
    );
    expect(withSession).not.toHaveBeenCalled();
  });
});
