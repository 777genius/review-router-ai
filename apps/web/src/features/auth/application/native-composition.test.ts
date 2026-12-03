import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextAuthOptions, Session } from "next-auth";
import { createNativeWebAuth } from "./native-composition";

const library = vi.hoisted(() => ({
  read: vi.fn<
    (options: NextAuthOptions) => Promise<Pick<Session, "user"> | null>
  >(),
}));

vi.mock("next-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next-auth")>()),
  getServerSession: library.read,
}));

const now = 1_800_000_000_000;
const expiry = now / 1_000 + 60;
const options: NextAuthOptions = {
  providers: [],
  secret: "native-composition-unit-secret-not-a-deployment",
  session: { strategy: "jwt" },
};

/**
 * Model the pinned public RSC boundary: the session callback sees verified JWT
 * data, while getServerSession returns its user projection without expires.
 * This unit control is not actual Next/crypto verification; real Web/R4 remains
 * the owning library/browser gate.
 */
function projectedRead(
  exp: number | undefined,
  projectedExpiry = expiry,
): void {
  library.read.mockImplementationOnce(async (configuration) => {
    const callback = configuration.callbacks?.session;
    if (callback === undefined) throw new Error("session_callback_missing");
    const projected = await callback({
      session: {
        user: { name: "Fixture" },
        expires: new Date(projectedExpiry * 1_000).toISOString(),
      },
      token: {
        ...(exp === undefined ? {} : { exp }),
        scmSessionId: "native-session-generation",
      },
      user: {
        id: "fixture-user",
        email: "fixture@example.invalid",
        emailVerified: null,
      },
      newSession: undefined,
      trigger: "update",
    });
    return projected.user === undefined ? {} : { user: projected.user };
  });
}

beforeEach(() => {
  library.read.mockReset();
  vi.spyOn(Date, "now").mockReturnValue(now);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("native Web session authority after public RSC projection", () => {
  it("retains a live signed deadline when the public expires field is removed", async () => {
    projectedRead(expiry);
    const read = await createNativeWebAuth(options).readSession();

    expect(read.session).not.toBeNull();
    expect(Object.hasOwn(read.session ?? {}, "expires")).toBe(false);
    expect(read.sessionId).toBe("native-session-generation");
    expect(read.central).toBeNull();
    expect(read.authority?.valid()).toBe(true);
  });

  it("cannot use a rolling presentation expiry to extend the original JWT deadline", async () => {
    projectedRead(expiry, expiry + 86_400);
    const read = await createNativeWebAuth(options).readSession();

    expect(read.authority?.valid()).toBe(true);
    vi.spyOn(Date, "now").mockReturnValue(expiry * 1_000);
    expect(read.authority?.valid()).toBe(false);
  });

  it("refuses an already expired JWT despite a future public presentation", async () => {
    projectedRead(now / 1_000 - 1, expiry + 86_400);
    const read = await createNativeWebAuth(options).readSession();

    expect(read.authority?.valid()).toBe(false);
  });

  it.each([
    ["missing", undefined],
    ["not finite", Number.POSITIVE_INFINITY],
    ["not a number", Number.NaN],
    ["fractional", expiry + 0.5],
    ["nonpositive", 0],
    ["unsafe milliseconds", Number.MAX_SAFE_INTEGER],
  ])(
    "refuses a %s trusted expiry rather than substituting the presentation",
    async (_name, value) => {
      // The table's two columns are narrowed without coercing caller input.
      if (typeof value !== "number" && value !== undefined)
        throw new Error("invalid_unit_expiry_fixture");
      projectedRead(value, expiry + 86_400);
      const read = await createNativeWebAuth(options).readSession();

      expect(read.authority?.valid()).toBe(false);
    },
  );

  it("preserves the existing session callback and its failure", async () => {
    const failure = new Error("owned_session_callback_failed");
    const withCallback: NextAuthOptions = {
      ...options,
      callbacks: {
        async session() {
          throw failure;
        },
      },
    };
    projectedRead(expiry);

    await expect(createNativeWebAuth(withCallback).readSession()).rejects.toBe(
      failure,
    );
  });

  it("does not create authority for a signed-out library result", async () => {
    library.read.mockResolvedValueOnce(null);
    const read = await createNativeWebAuth(options).readSession();

    expect(read).toEqual({
      session: null,
      sessionId: null,
      central: null,
      authority: null,
    });
  });
});
