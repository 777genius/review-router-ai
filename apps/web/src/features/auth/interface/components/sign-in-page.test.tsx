import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebAuthPublicConfiguration } from "../../application/composition";
import { AuthSignInProvider } from "./auth-sign-in-context";

const { auth, redirect } = vi.hoisted(() => ({
  auth: {
    publicConfiguration: vi.fn(
      (): WebAuthPublicConfiguration => ({
        kind: "central",
        provider: "identity",
        brokerHints: {},
        accountCreation: "automatic",
        accountManagement: {
          linkedAccounts: "/",
          signingIn: "/",
          deviceActivity: "/",
        },
      }),
    ),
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

describe("native sign-in options", () => {
  it.each([
    { github: true, gitlab: false },
    { github: false, gitlab: true },
    { github: true, gitlab: true },
  ])(
    "offers configured methods after an OAuth callback error (%j)",
    async ({ github, gitlab }) => {
      const configuration = { kind: "native", github, gitlab } as const;
      auth.publicConfiguration.mockReturnValueOnce(configuration);
      const page = await SignInPage({
        searchParams: Promise.resolve({ error: "OAuthCallback" }),
      });
      const html = renderToStaticMarkup(
        <AuthSignInProvider configuration={configuration}>
          {page}
        </AuthSignInProvider>,
      );

      expect(html).toContain('role="alert"');
      expect(html).toContain(
        "Sign-in could not be completed. Please try again.",
      );
      expect(html).not.toContain("Source connected");
      expect(html.includes("Continue with GitHub")).toBe(github);
      expect(html.includes("Continue with GitLab")).toBe(gitlab);
    },
  );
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
