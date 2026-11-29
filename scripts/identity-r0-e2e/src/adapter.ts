import assert from "node:assert/strict";
import type {
  Adapter,
  AdapterAccount,
  AdapterSession,
  AdapterUser,
} from "next-auth/adapters";
import type { CentralUserFacts } from "@reviewrouter/features-auth/central-session";
import { CallbackTransaction, digest } from "./transaction.ts";

function user(facts: CentralUserFacts): AdapterUser {
  assert.equal(facts.primaryEmail, null);
  // The pinned public type requires string. This empty projection is never
  // persisted or used for identity lookup and is removed from the public session.
  return {
    id: facts.userId,
    name: null,
    email: "",
    image: facts.avatarUrl,
    emailVerified: null,
  };
}

/** Public NextAuth adapter over Review Router's actual auth-owned persistence. */
export function createAdapter(owner: CallbackTransaction): Adapter {
  const read = async (token: string) =>
    (await owner.session()).findSession(digest(token));
  return {
    async getUser(id) {
      return owner.operation(async () => {
        const facts = await (await owner.login()).findBoundUserById(id);
        return facts === null ? null : user(facts);
      });
    },
    async getUserByAccount(account) {
      return owner.operation(async () => {
        const proof = owner.admission();
        assert.equal(account.provider, "keycloak");
        assert.equal(account.providerAccountId, proof.accountId);
        const facts = await (await owner.login()).findBoundUser();
        return facts === null ? null : user(facts);
      });
    },
    async getUserByEmail() {
      return owner.operation(async () => {
        throw new Error("R0 never resolves ownership by email");
      });
    },
    async createUser() {
      return owner.operation(async () =>
        user(await (await owner.login()).createNewUser()),
      );
    },
    async linkAccount(account: AdapterAccount) {
      await owner.operation(async () => {
        const proof = owner.admission();
        assert.equal(account.provider, "keycloak");
        assert.equal(account.providerAccountId, proof.accountId);
        await (await owner.login()).assertBoundUser(account.userId);
        // Provider tokens deliberately have no persistence field.
      });
    },
    async createSession(input) {
      return owner.operation(async () => {
        const facts = await (
          await owner.login()
        ).issueSession({
          tokenDigest: digest(input.sessionToken),
          userId: input.userId,
          requestedExpiresAt: input.expires,
        });
        const session: AdapterSession = {
          sessionToken: input.sessionToken,
          userId: facts.userId,
          expires: facts.expiresAt,
        };
        owner.issue(session);
        return session;
      });
    },
    async getSessionAndUser(token) {
      return owner.operation(async () => {
        const facts = await read(token);
        return facts === null
          ? null
          : {
              user: user(facts.user),
              session: {
                sessionToken: token,
                userId: facts.session.userId,
                expires: facts.session.expiresAt,
              },
            };
      });
    },
    async updateSession(input) {
      return owner.operation(async () => {
        const facts = await read(input.sessionToken);
        if (facts === null) return null;
        assert.ok(input.expires !== undefined);
        await owner.rollingAttempt(facts.session.sessionId, input.expires);
        return {
          sessionToken: input.sessionToken,
          userId: facts.session.userId,
          expires: facts.session.expiresAt,
        };
      });
    },
    async deleteSession(token) {
      await owner.operation(async () => {
        await (await owner.session()).revokeSession(digest(token));
      });
    },
    async updateUser() {
      return owner.operation(async () => {
        throw new Error("Profile mutation is outside the R0 fixture");
      });
    },
  };
}
