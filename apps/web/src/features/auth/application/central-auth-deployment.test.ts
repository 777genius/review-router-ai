import { describe, expect, it, vi } from "vitest";

const construct = vi.fn(() =>
  // Frozen: its fixed properties must not break the proxy's invariants.
  Object.freeze({
    publicConfiguration: () => ({ kind: "central" as const }),
    readSession: async () => null,
    close: async () => undefined,
  }),
);

vi.mock("./central-production-composition", () => ({
  createProductionCentralWebAuth: construct,
}));

describe("lazy central webAuth", () => {
  it("answers reflection for the real composition, constructed once on first use", async () => {
    const { webAuth } = await import("./central-auth-deployment");
    expect(construct).not.toHaveBeenCalled();
    // Awaiting it must not construct the composition either.
    expect(await Promise.resolve(webAuth)).toBe(webAuth);
    expect(construct).not.toHaveBeenCalled();

    expect("readSession" in webAuth).toBe(true);
    expect("missing" in webAuth).toBe(false);
    expect(Object.keys(webAuth)).toEqual([
      "publicConfiguration",
      "readSession",
      "close",
    ]);
    expect(Object.hasOwn(webAuth, "close")).toBe(true);
    expect(webAuth.publicConfiguration().kind).toBe("central");
    expect(construct).toHaveBeenCalledOnce();
  });
});
