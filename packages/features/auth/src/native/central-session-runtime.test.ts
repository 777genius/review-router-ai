import { describe, expect, it, vi } from "vitest";
import type { CentralSessionAuthorityPort } from "../application/ports/central-session-authority-port";

async function bundledCopy() {
  // A fresh module instance stands for another server bundle that inlined the leaf.
  vi.resetModules();
  return import("./central-session-runtime");
}

describe("central session runtime", () => {
  it("shares one live authority across separately bundled copies in a process", async () => {
    const authority = {} as CentralSessionAuthorityPort;
    const createAuthority = vi.fn(() => authority);
    const route = await bundledCopy();
    const page = await bundledCopy();
    expect(page.prepareCentralSessionRuntime).not.toBe(
      route.prepareCentralSessionRuntime,
    );

    const configuration = "a".repeat(64);
    expect(
      route.prepareCentralSessionRuntime(configuration, createAuthority),
    ).toBe(authority);
    expect(
      page.prepareCentralSessionRuntime(configuration, () => {
        throw new Error("second_authority_constructed");
      }),
    ).toBe(authority);
    expect(createAuthority).toHaveBeenCalledTimes(1);
    expect(() =>
      page.prepareCentralSessionRuntime("b".repeat(64), createAuthority),
    ).toThrow("central_session_configuration_changed");
  });
});
