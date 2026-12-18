import { afterEach, describe, expect, it, vi } from "vitest";

const { auth, redirect } = vi.hoisted(() => ({
  auth: {
    publicConfiguration: vi.fn(() => ({
      kind: "central",
      brokerHints: [],
      accountCreation: true,
    })),
    readSession: vi.fn(async () => ({ session: {} })),
    canSignInSilently: vi.fn(async () => false),
  },
  redirect: vi.fn((url: string): never => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

vi.mock("../../application/auth-deployment", () => ({ webAuth: auth }));
vi.mock("next/navigation", () => ({ redirect }));

import { SignInPage } from "./sign-in-page";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("sign-in callback for an existing session", () => {
  it.each([
    ["/reviews?tab=1#latest", "/reviews?tab=1#latest"],
    ["https://rr.example/reviews?tab=1#latest", "/reviews?tab=1#latest"],
    ["https://rr.example//evil.example", "/dashboard"],
    ["//evil.example", "/dashboard"],
    ["/\\evil.example", "/dashboard"],
    ["/foo\nbar", "/dashboard"],
    ["https://evil.example/", "/dashboard"],
  ])("safely handles %j", async (callbackUrl, expected) => {
    vi.stubEnv("NEXTAUTH_URL", "https://rr.example");
    await expect(
      SignInPage({
        searchParams: Promise.resolve({ error: "SignInFailed", callbackUrl }),
      }),
    ).rejects.toThrow(`REDIRECT:${expected}`);
    expect(redirect).toHaveBeenCalledWith(expected);
  });
});
