import type {
  Adapter,
  AdapterAccount,
  AdapterSession,
  AdapterUser,
} from "next-auth/adapters";
import {
  CentralSessionFailure,
  type CentralUserFacts,
} from "@reviewrouter/features-auth/central-session";
import {
  CentralSessionRequest,
  centralSessionDigest,
} from "./central-session-request";

function user(facts: CentralUserFacts): AdapterUser {
  return {
    id: facts.userId,
    name: null,
    // Required only by the public library type; never lookup/persist by email.
    email: "",
    image: facts.avatarUrl,
    emailVerified: null,
  };
}

function requireAccount(
  account: {
    readonly provider: string;
    readonly providerAccountId: string;
  },
  owner: CentralSessionRequest,
): void {
  if (
    account.provider !== "identity" ||
    account.providerAccountId !== owner.admission().facts.accountId
  )
    throw new CentralSessionFailure("owner-conflict");
}

export function createCentralNextAuthAdapter(
  owner: CentralSessionRequest,
): Adapter {
  const read = (token: string) =>
    owner.readSession(centralSessionDigest(token));
  return {
    async getUser(id) {
      return owner.operation(async () => {
        const facts = await (await owner.login()).findBoundUserById(id);
        return facts === null ? null : user(facts);
      });
    },
    async getUserByAccount(account) {
      return owner.operation(async () => {
        requireAccount(account, owner);
        const facts = await (await owner.login()).findBoundUser();
        return facts === null ? null : user(facts);
      });
    },
    async getUserByEmail() {
      return owner.operation(async () => {
        throw new CentralSessionFailure("migration-required");
      });
    },
    async createUser() {
      return owner.operation(async () =>
        user(await (await owner.login()).createNewUser()),
      );
    },
    async linkAccount(account: AdapterAccount) {
      await owner.operation(async () => {
        requireAccount(account, owner);
        await (await owner.login()).assertBoundUser(account.userId);
      });
    },
    async createSession(input) {
      return owner.operation(async () => {
        const refreshToken = owner.renewalToken();
        const facts = await (
          await owner.login()
        ).issueSession({
          tokenDigest: centralSessionDigest(input.sessionToken),
          userId: input.userId,
          requestedExpiresAt: input.expires,
          ...(refreshToken === undefined ? {} : { refreshToken }),
        });
        const session: AdapterSession = {
          sessionToken: input.sessionToken,
          userId: facts.userId,
          // The browser keeps the cookie of a session the server can renew.
          expires: refreshToken === undefined ? facts.expiresAt : input.expires,
        };
        owner.issue(session, facts);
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
        return {
          sessionToken: input.sessionToken,
          userId: facts.session.userId,
          expires: facts.session.expiresAt,
        };
      });
    },
    async deleteSession(token) {
      await owner.operation(async () => {
        await owner.revokeSession(centralSessionDigest(token));
      });
    },
    async updateUser() {
      return owner.operation(async () => {
        throw new CentralSessionFailure("invalid-input");
      });
    },
  };
}
