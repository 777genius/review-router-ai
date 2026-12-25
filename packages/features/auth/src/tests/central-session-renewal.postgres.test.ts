import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  CentralAdmissionFacts,
  CentralSessionFacts,
} from "../domain/central-session";
import {
  centralAdmission,
  createCentralSessionTestDatabase,
  type CentralSessionTestDatabase,
} from "./central-session-postgres-fixture";

const adminUrl = process.env.AUTH_TEST_POSTGRES_ADMIN_URL;

describe.skipIf(!adminUrl)("central session renewal on PostgreSQL", () => {
  let database: CentralSessionTestDatabase;
  beforeAll(async () => {
    if (!adminUrl) throw new Error("auth_test_postgres_admin_url_required");
    vi.stubEnv("REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY", "TEST_".repeat(8));
    database = await createCentralSessionTestDatabase(adminUrl);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await database?.close();
  });

  async function signedIn(refreshToken?: string): Promise<{
    admission: CentralAdmissionFacts;
    session: CentralSessionFacts;
  }> {
    const admission = await centralAdmission(database.sql);
    let session: CentralSessionFacts | undefined;
    await database.store.withLogin(admission, "explicit-new", async (login) => {
      const owner = await login.createNewUser();
      session = await login.issueSession({
        tokenDigest: randomBytes(32).toString("hex"),
        userId: owner.userId,
        requestedExpiresAt: new Date(Date.now() + 120_000),
        ...(refreshToken === undefined ? {} : { refreshToken }),
      });
      return true;
    });
    if (session === undefined) throw new Error("session_required");
    return { admission, session };
  }

  const stored = (session: CentralSessionFacts) =>
    database.prisma.authSession.findUniqueOrThrow({
      where: { id: session.sessionId },
    });

  function extended(
    admission: CentralAdmissionFacts,
    byMs: number,
  ): CentralAdmissionFacts {
    return {
      ...admission,
      admissionExpiresAt: new Date(
        admission.admissionExpiresAt.getTime() + byMs,
      ),
      sessionDeadline: new Date(admission.sessionDeadline.getTime() + byMs),
    };
  }

  it("lets one of many concurrent claims use the one-time token and stores it encrypted", async () => {
    const { session } = await signedIn("TEST_refresh_1");
    const { tokenDigest } = session;
    expect((await stored(session)).refreshTokenCiphertext).not.toContain(
      "TEST_refresh",
    );
    const claims = await Promise.all(
      Array.from({ length: 8 }, () => database.store.claimRenewal(tokenDigest)),
    );
    const won = claims.filter((claim) => claim !== "busy");
    expect(won).toHaveLength(1);
    const claim = won[0];
    if (!claim) throw new Error("claim_required");
    expect(claim.refreshToken).toBe("TEST_refresh_1");

    expect(
      await database.store.saveRenewal(
        tokenDigest,
        claim.claimedUntil,
        "TEST_refresh_2",
      ),
    ).toBe(true);
    // A holder whose lease was taken over cannot restore its spent token.
    expect(
      await database.store.saveRenewal(
        tokenDigest,
        claim.claimedUntil,
        "TEST_refresh_1",
      ),
    ).toBe(false);
    expect(await database.store.claimRenewal(tokenDigest)).toMatchObject({
      refreshToken: "TEST_refresh_2",
    });
    await database.prisma.authSession.update({
      where: { id: session.sessionId },
      data: { refreshClaimedUntil: new Date(Date.now() - 1_000) },
    });
    expect(await database.store.claimRenewal(tokenDigest)).toMatchObject({
      refreshToken: "TEST_refresh_2",
    });
  });

  it("does not open a token copied from another session", async () => {
    const victim = await signedIn("TEST_refresh_victim");
    const thief = await signedIn("TEST_refresh_thief");
    const { refreshTokenCiphertext } = await stored(victim.session);
    await database.prisma.authSession.update({
      where: { id: thief.session.sessionId },
      data: { refreshTokenCiphertext },
    });
    expect(
      await database.store.claimRenewal(thief.session.tokenDigest),
    ).toBeNull();
    expect(
      await database.store.claimRenewal(victim.session.tokenDigest),
    ).toMatchObject({ refreshToken: "TEST_refresh_victim" });
  });

  it("extends the same session only for the same sign-in and never shortens it", async () => {
    const { admission, session } = await signedIn("TEST_refresh_1");
    const longer = extended(admission, 60_000);
    expect(
      await database.store.renewSession(session.tokenDigest, longer),
    ).toMatchObject({
      sessionId: session.sessionId,
      expiresAt: longer.sessionDeadline,
    });
    expect(
      await database.store.renewSession(
        session.tokenDigest,
        extended(admission, 30_000),
      ),
    ).toMatchObject({ expiresAt: longer.sessionDeadline });
    expect(
      await database.store.renewSession(session.tokenDigest, {
        ...extended(admission, 90_000),
        authoritySessionId: "another-sign-in",
      }),
    ).toBeNull();
    await expect(
      database.prisma.authSession.update({
        where: { id: session.sessionId },
        data: { expiresAt: session.expiresAt },
      }),
    ).rejects.toThrow("auth_session_facts_immutable");
  });

  it("keeps a session without a token at its original deadline", async () => {
    const { admission, session } = await signedIn();
    expect(await database.store.claimRenewal(session.tokenDigest)).toBeNull();
    expect(
      await database.store.renewSession(
        session.tokenDigest,
        extended(admission, 60_000),
      ),
    ).toBeNull();
    await expect(
      database.prisma.authSession.update({
        where: { id: session.sessionId },
        data: { expiresAt: new Date(session.expiresAt.getTime() - 1) },
      }),
    ).rejects.toThrow("auth_session_facts_immutable");
    await expect(
      database.prisma.authSession.update({
        where: { id: session.sessionId },
        data: { refreshTokenCiphertext: "late" },
      }),
    ).rejects.toThrow("auth_session_facts_immutable");
  });

  it("erases tokens of long abandoned sessions at the owner's next sign-in", async () => {
    const { admission, session } = await signedIn("TEST_refresh_1");
    const { id, tokenDigest, ...facts } = await stored(session);
    const now = Date.now();
    const ago = (days: number) => new Date(now - days * 86_400_000);
    const [abandoned, recent] = await Promise.all(
      [31, 29].map((days) =>
        database.prisma.authSession.create({
          data: {
            ...facts,
            tokenDigest: randomBytes(32).toString("hex"),
            authenticatedAt: ago(days + 1),
            createdAt: ago(days + 1),
            admissionExpiresAt: ago(days),
            sessionDeadline: ago(days),
            expiresAt: ago(days),
          },
        }),
      ),
    );
    if (!abandoned || !recent) throw new Error("sessions_required");
    await database.store.withLogin(
      admission,
      "existing-bound",
      async (login) => {
        await login.issueSession({
          tokenDigest: randomBytes(32).toString("hex"),
          userId: session.userId,
          requestedExpiresAt: new Date(Date.now() + 120_000),
        });
        return true;
      },
    );
    const token = async (where: { id: string } | { tokenDigest: string }) =>
      (await database.prisma.authSession.findUniqueOrThrow({ where }))
        .refreshTokenCiphertext;
    expect(await token({ id: abandoned.id })).toBeNull();
    expect(await token({ id: recent.id })).not.toBeNull();
    expect(await token({ id, tokenDigest })).not.toBeNull();
  });

  it("erases the token on every revocation and hands it to sign-out once", async () => {
    const { admission, session } = await signedIn("TEST_refresh_1");
    const claim = await database.store.claimRenewal(session.tokenDigest);
    if (claim === null || claim === "busy") throw new Error("claim_required");
    const tokens: (string | undefined)[] = [];
    for (let attempt = 0; attempt < 2; attempt += 1)
      await database.store.withSession(async (transaction) => {
        const ended = await transaction.revokeSession(session.tokenDigest);
        tokens.push(ended?.refreshToken);
        return true;
      });
    expect(tokens).toEqual(["TEST_refresh_1", undefined]);
    expect((await stored(session)).refreshTokenCiphertext).toBeNull();
    // A renewal already in flight cannot bring the session back.
    expect(
      await database.store.saveRenewal(
        session.tokenDigest,
        claim.claimedUntil,
        "TEST_refresh_2",
      ),
    ).toBe(false);
    expect(
      await database.store.renewSession(
        session.tokenDigest,
        extended(admission, 60_000),
      ),
    ).toBeNull();

    const other = await signedIn("TEST_refresh_3");
    await database.prisma.authSession.updateMany({
      where: { id: other.session.sessionId },
      data: { revokedAt: new Date() },
    });
    expect((await stored(other.session)).refreshTokenCiphertext).toBeNull();
  });
});
