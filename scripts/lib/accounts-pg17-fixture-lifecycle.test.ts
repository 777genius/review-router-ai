import { describe, expect, it, vi } from "vitest";
import { withAccountsFixtureCleanup } from "./accounts-pg17-fixture-lifecycle.mjs";

describe("accounts PG fixture cleanup", () => {
  it("fails if container removal fails and still removes the temporary directory", async () => {
    const removeDirectory = vi.fn();
    await expect(
      withAccountsFixtureCleanup(
        async () => "passed",
        [
          () => {
            throw new Error("container removal failed");
          },
          removeDirectory,
        ],
      ),
    ).rejects.toMatchObject({ message: "accounts_fixture_cleanup_failed" });
    expect(removeDirectory).toHaveBeenCalledOnce();
  });
  it("preserves the original test error when cleanup also fails", async () => {
    const original = new Error("original test failure");
    const directory = vi.fn();
    const result = await withAccountsFixtureCleanup(async () => {
      throw original;
    }, [
      () => {
        throw new Error("container removal failed");
      },
      directory,
    ]).catch((error) => error);
    expect(result).toBeInstanceOf(AggregateError);
    expect(result.cause).toBe(original);
    expect(result.errors[0]).toBe(original);
    expect(directory).toHaveBeenCalledOnce();
  });
  it("cleans up a temporary directory after an early setup error", async () => {
    const original = new Error("listen failed");
    const directory = vi.fn();
    await expect(
      withAccountsFixtureCleanup(async () => {
        throw original;
      }, [directory]),
    ).rejects.toBe(original);
    expect(directory).toHaveBeenCalledOnce();
  });
});
