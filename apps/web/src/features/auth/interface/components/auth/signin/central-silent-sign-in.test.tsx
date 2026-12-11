// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signIn } from "next-auth/react";
import { CentralSilentSignIn } from "./central-silent-sign-in";

vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));

afterEach(() => {
  vi.clearAllMocks();
  cleanup();
});

describe("CentralSilentSignIn", () => {
  it("starts one prompt=none attempt and drops its status when the attempt rejects", async () => {
    vi.mocked(signIn).mockRejectedValue(new SyntaxError("not JSON"));

    render(
      <StrictMode>
        <CentralSilentSignIn callbackUrl="https://rr.example/dashboard" />
      </StrictMode>,
    );

    expect(screen.getByRole("status").textContent).toBe(
      "Signing you back in...",
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledWith(
      "identity",
      { callbackUrl: "https://rr.example/dashboard" },
      { prompt: "none" },
    );
  });
});
