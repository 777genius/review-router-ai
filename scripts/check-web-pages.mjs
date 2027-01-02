#!/usr/bin/env node
/* global fetch */
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { hasH1Text } from "./lib/server-rendered-heading.ts";
import {
  isGitHubAuthConfigured,
  isGitLabAuthConfigured,
} from "../apps/web/src/features/auth/application/auth-env.ts";

const repoCodexCommandFragment =
  "Copy and run the complete command generated there";
const installCodexFragment = "/install/codex";
const setupNonceFragment = "short-lived setup nonce";
const gettingStartedNamespaceFragment = "Server-issued versioned namespace";
const securityNamespaceFragment = "server-issued versioned namespace";
const commonTexts = ["ReviewRouter", "Security", "Support"];
const landingHeroText = "Full control and security";
// A dashboard visit without configured auth, or with a live session but no
// usable owner, streams a redirect to the landing page.
const signedOutHomeRedirect = "NEXT_REDIRECT;replace;/;307;";
const signInActions = [
  ...(isGitHubAuthConfigured() ? ["Continue with GitHub"] : []),
  ...(isGitLabAuthConfigured() ? ["Continue with GitLab"] : []),
];

const pages = [
  [
    "/",
    [landingHeroText, "AI code review", "OpenCodeReview", "Install GitHub App"],
  ],
  [
    "/auth/signin",
    [
      "Sign in to ReviewRouter",
      ...(signInActions.length ? signInActions : ["Sign-in is unavailable"]),
    ],
  ],
  [
    "/auth/signin?error=OAuthCallback",
    [
      'role="alert"',
      signInActions.length ? "Please try again." : "Sign-in is unavailable",
    ],
  ],
  ["/dashboard", []],
  ["/setup", ["Set up ReviewRouter", "Already installed? Sign in"]],
  [
    "/getting-started",
    [
      "Getting started",
      repoCodexCommandFragment,
      gettingStartedNamespaceFragment,
    ],
  ],
  [
    "/security",
    [
      "Code and secrets stay under your control",
      installCodexFragment,
      setupNonceFragment,
      securityNamespaceFragment,
    ],
  ],
  ["/fair-use", ["Fair use"]],
  ["/disconnect", ["Disconnect"]],
  ["/privacy", ["Privacy"]],
  ["/terms", ["Terms"]],
  ["/support", ["Get help with ReviewRouter", "support@reviewrouter.org"]],
];

const rotatingActionRef =
  process.env.REVIEW_ROUTER_CODEX_ROTATING_ACTION_REF?.trim() ?? "";
const rotatingActionMatch = rotatingActionRef.match(
  /^([^/@\s]+\/[^/@\s]+)@([a-f0-9]{40})$/i,
);
if (!rotatingActionMatch) {
  throw new Error(
    "REVIEW_ROUTER_CODEX_ROTATING_ACTION_REF must be owner/repository@40-character-SHA",
  );
}
const [, rotatingActionRepository, rotatingActionSha] = rotatingActionMatch;

const redirectChecks = [
  ["/status", "/support"],
  [
    "/install/codex",
    `https://raw.githubusercontent.com/${rotatingActionRepository}/${rotatingActionSha}/scripts/seed-codex-rotating-auth.sh`,
  ],
];

const port = Number(process.env.REVIEW_ROUTER_WEB_SMOKE_PORT ?? 3300);
const baseUrl = `http://127.0.0.1:${port}`;
const output = [];

const child = spawn(
  "pnpm",
  [
    "--filter",
    "@reviewrouter/web",
    "exec",
    "next",
    "start",
    "--hostname",
    "127.0.0.1",
    "-p",
    String(port),
  ],
  {
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  },
);

child.stdout.on("data", (chunk) => output.push(chunk.toString()));
child.stderr.on("data", (chunk) => output.push(chunk.toString()));

const fail = async (message) => {
  child.kill("SIGTERM");
  await delay(250);
  if (!child.killed) child.kill("SIGKILL");
  console.error(`ERROR: ${message}`);
  console.error(output.join("").slice(-4000));
  process.exit(1);
};

const waitForServer = async () => {
  const deadline = Date.now() + 20_000;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      await fail(`web smoke server exited with code ${child.exitCode}`);
    }

    try {
      const response = await fetch(baseUrl, {
        signal: globalThis.AbortSignal.timeout(
          Math.max(1, deadline - Date.now()),
        ),
      });
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }

    await delay(250);
  }

  await fail("web smoke server did not become ready within 20s");
};

try {
  await waitForServer();

  for (const [path, expectedTexts] of pages) {
    const url = `${baseUrl}${path}`;
    const response = await fetch(url);
    if (!response.ok) {
      await fail(`${path} returned HTTP ${response.status}`);
    }

    const html = await response.text();
    if (path === "/") {
      const discoveryLinks = html.match(/<link\b[^>]*>/gi) ?? [];
      const hasCoveringFile = discoveryLinks.some((tag) => {
        const coversSite = /\brel="describedby"/.test(tag);
        const pointsToLlmsTxt = /\bhref="\/llms\.txt"/.test(tag);
        return coversSite && pointsToLlmsTxt;
      });
      if (!hasCoveringFile) {
        await fail("home missing llms.txt v2 describedby link");
      }
    }
    if (path === "/") {
      // Verify the price on the actual free WebApplication, not an unrelated
      // JSON-LD object or an arbitrary HTML substring.
      const schemaNodes = [
        ...html.matchAll(
          /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
        ),
      ].flatMap(([, json]) => {
        const schema = JSON.parse(json);
        return Array.isArray(schema?.["@graph"]) ? schema["@graph"] : [schema];
      });
      const freeControlPlanes = schemaNodes.filter(
        (node) =>
          node &&
          typeof node === "object" &&
          node["@type"] === "WebApplication" &&
          typeof node["@id"] === "string" &&
          node["@id"].endsWith("/#free-ci-control-plane"),
      );
      if (
        freeControlPlanes.length !== 1 ||
        freeControlPlanes[0].offers?.["@type"] !== "Offer" ||
        freeControlPlanes[0].offers?.price !== "0" ||
        freeControlPlanes[0].offers?.priceCurrency !== "USD"
      ) {
        await fail(
          "home missing the current free CI control-plane structured offer",
        );
      }
    }
    if (
      path === "/getting-started" &&
      (html.includes("curl -fsSL ") || html.includes("curl -q -fsSL "))
    ) {
      await fail(
        `${path} included a rotating bootstrap that permits redirects or ambient curl config`,
      );
    }
    for (const expectedText of commonTexts) {
      if (!html.includes(expectedText)) {
        await fail(
          `${path} did not include shared navigation text: ${expectedText}`,
        );
      }
    }
    for (const expectedText of expectedTexts) {
      const found =
        path === "/auth/signin" && expectedText === "Sign in to ReviewRouter"
          ? hasH1Text(html, expectedText)
          : html.includes(expectedText);
      if (!found) {
        await fail(`${path} did not include expected text: ${expectedText}`);
      }
    }
  }

  // Assert the published static discovery routes are actually served as text.
  const discoveryResources = [
    {
      path: "/llms.txt",
      required: [
        "# ReviewRouter",
        "openapi.json",
        "auth.md",
        "not a general agent action API",
      ],
    },
    {
      path: "/auth.md",
      required: [
        "# ReviewRouter authentication",
        "GitHub",
        "OAuth",
        "no public general-purpose agent OAuth",
      ],
    },
    {
      path: "/agents.md",
      required: [
        "# How AI assistants",
        "setup PR",
        "not available for purchase",
      ],
    },
  ];
  for (const { path, required } of discoveryResources) {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { accept: "text/plain" },
      redirect: "manual",
    });
    if (response.status !== 200)
      await fail(`${path} returned HTTP ${response.status}`);
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.startsWith("text/") || contentType.includes("html")) {
      await fail(`${path} must return plain text/Markdown, got ${contentType}`);
    }
    const content = await response.text();
    if (content.toLowerCase().includes("<!doctype html")) {
      await fail(`${path} returned HTML`);
    }
    for (const expected of required) {
      if (!content.includes(expected)) {
        await fail(`${path} missing required guidance: ${expected}`);
      }
    }
  }

  const dashboardPostInstallResponse = await fetch(
    `${baseUrl}/dashboard?installation_id=123&setup_action=install`,
    { redirect: "manual" },
  );
  if ([301, 302, 303, 307, 308].includes(dashboardPostInstallResponse.status)) {
    const dashboardPostInstallLocation =
      dashboardPostInstallResponse.headers.get("location") ?? "";
    assertIncludes(
      dashboardPostInstallLocation,
      "installation_id=123",
      "dashboard post-install redirect should preserve installation id",
    );
    assertIncludes(
      dashboardPostInstallLocation,
      "setup_action=install",
      "dashboard post-install redirect should preserve setup action",
    );
  } else if (dashboardPostInstallResponse.ok) {
    const dashboardPostInstallHtml = await dashboardPostInstallResponse.text();
    assertDashboardOrSignedOutSignIn(
      dashboardPostInstallHtml,
      [
        landingHeroText,
        "Finish ReviewRouter setup",
        "Manage repository review rollout",
        "ReviewRouter is a metadata control plane",
        signedOutHomeRedirect,
        // Signed-out visitors are handed off to /setup with the install query.
        "NEXT_REDIRECT;replace;/setup?installation_id=123",
      ],
      "installation_id=123",
      "dashboard post-install should render landing, setup handoff, dashboard, or signed-out metadata shell",
    );
    assertNotIncludes(
      dashboardPostInstallHtml,
      "This page couldn",
      "dashboard post-install should not render an error page",
    );
  } else {
    await fail(
      `/dashboard post-install returned HTTP ${dashboardPostInstallResponse.status}`,
    );
  }

  const dashboardCleanResponse = await fetch(
    `${baseUrl}/dashboard?workspace=777genius&section=repositories&notice=app_installed&installation_id=123`,
    { redirect: "manual" },
  );
  if ([301, 302, 303, 307, 308].includes(dashboardCleanResponse.status)) {
    const dashboardCleanLocation =
      dashboardCleanResponse.headers.get("location") ?? "";
    assertIncludes(
      dashboardCleanLocation,
      "/dashboard?",
      "stale install query should stay on dashboard",
    );
    assertIncludes(
      dashboardCleanLocation,
      "workspace=777genius",
      "stale install query should preserve workspace",
    );
    if (dashboardCleanLocation.includes("installation_id=")) {
      await fail("stale install query should drop installation_id");
    }
  } else if (dashboardCleanResponse.ok) {
    const dashboardCleanHtml = await dashboardCleanResponse.text();
    // Streamed pages carry the redirect in an RSC template instead of a
    // Location header: it must stay on the dashboard and drop the install id.
    const dashboardCleanRedirect = dashboardCleanHtml.match(
      /NEXT_REDIRECT;replace;(\/dashboard\?[^"]*?);30\d;/,
    )?.[1];
    if (dashboardCleanRedirect !== undefined) {
      assertIncludes(
        dashboardCleanRedirect,
        "workspace=777genius",
        "stale install query should preserve workspace",
      );
      assertNotIncludes(
        dashboardCleanRedirect,
        "installation_id=",
        "stale install query should drop installation_id",
      );
    } else {
      assertDashboardOrSignedOutSignIn(
        dashboardCleanHtml,
        [
          landingHeroText,
          "Manage repository review rollout",
          "ReviewRouter is a metadata control plane",
          signedOutHomeRedirect,
        ],
        "workspace=777genius",
        "stale install query should render landing, dashboard, or signed-out metadata shell",
      );
    }
    assertNotIncludes(
      dashboardCleanHtml,
      "This page couldn",
      "stale install query should not render an error page",
    );
  } else {
    await fail(
      `/dashboard stale install query returned HTTP ${dashboardCleanResponse.status}`,
    );
  }

  const postInstallResponse = await fetch(
    `${baseUrl}/setup?installation_id=123&setup_action=install`,
  );
  if (!postInstallResponse.ok) {
    await fail(
      `/setup post-install returned HTTP ${postInstallResponse.status}`,
    );
  }
  const postInstallHtml = await postInstallResponse.text();
  assertIncludes(
    postInstallHtml,
    "GitHub App installed",
    "post-install dashboard did not include install notice",
  );
  assertIncludes(
    postInstallHtml,
    "Sign in with GitHub",
    "post-install dashboard did not include primary sign-in CTA",
  );
  assertIncludes(
    postInstallHtml,
    "GitHub confirmed the App install",
    "post-install dashboard did not clearly explain the App is installed",
  );
  assertIncludes(
    postInstallHtml,
    "Installation #",
    "post-install dashboard did not expose installation metadata as a small chip",
  );
  assertIncludes(
    postInstallHtml,
    "123",
    "post-install dashboard did not include the GitHub installation id",
  );
  assertNotIncludes(
    postInstallHtml,
    "Installation ID: 123",
    "post-install dashboard should not put raw installation ids in the main copy",
  );
  assertIncludes(
    postInstallHtml,
    "Finish ReviewRouter setup",
    "post-install dashboard did not show the setup handoff title",
  );
  assertNotIncludes(
    postInstallHtml,
    "Choose only the repositories to review.",
    "post-install dashboard should not ask users to install the App again",
  );
  assertNotIncludes(
    postInstallHtml,
    "Install or manage App",
    "post-install dashboard should not show install as the primary next action",
  );
  assertNotIncludes(
    postInstallHtml,
    "Search synced App repositories",
    "setup should not contain repository management",
  );
  assertNotIncludes(
    postInstallHtml,
    "Provider secrets",
    "setup should not contain provider secret management",
  );
  const authSignInRedirectResponse = await fetch(
    `${baseUrl}/api/auth/signin?callbackUrl=%2Fdashboard`,
    { redirect: "manual" },
  );
  if (![301, 302, 303, 307, 308].includes(authSignInRedirectResponse.status)) {
    await fail(
      `/api/auth/signin returned HTTP ${authSignInRedirectResponse.status}; expected redirect to branded sign-in page`,
    );
  }
  const authSignInRedirectLocation =
    authSignInRedirectResponse.headers.get("location");
  if (
    !authSignInRedirectLocation?.startsWith(
      `${baseUrl}/auth/signin?callbackUrl=`,
    ) &&
    !authSignInRedirectLocation?.startsWith("/auth/signin?callbackUrl=")
  ) {
    await fail(
      `/api/auth/signin redirected to ${authSignInRedirectLocation}; expected /auth/signin`,
    );
  }

  const setupPrDashboardResponse = await fetch(
    `${baseUrl}/dashboard?notice=setup_pr_ready&repository=owner%2Frepo&pr=https%3A%2F%2Fgithub.com%2Fowner%2Frepo%2Fpull%2F1`,
  );
  if (!setupPrDashboardResponse.ok) {
    await fail(
      `/dashboard setup PR notice returned HTTP ${setupPrDashboardResponse.status}`,
    );
  }
  const setupPrDashboardHtml = await setupPrDashboardResponse.text();
  assertDashboardOrSignedOutSignIn(
    setupPrDashboardHtml,
    [
      landingHeroText,
      "Manage repository review rollout",
      "ReviewRouter is a metadata control plane",
      signedOutHomeRedirect,
    ],
    "notice=setup_pr_ready",
    "dashboard setup PR notice should render landing or dashboard",
  );
  assertNotIncludes(
    setupPrDashboardHtml,
    "This page couldn",
    "dashboard setup PR notice should not render an error page when no workspace exists",
  );

  const syncDashboardResponse = await fetch(
    `${baseUrl}/dashboard?notice=sync_requested`,
  );
  if (!syncDashboardResponse.ok) {
    await fail(
      `/dashboard sync notice returned HTTP ${syncDashboardResponse.status}`,
    );
  }
  const syncDashboardHtml = await syncDashboardResponse.text();
  assertDashboardOrSignedOutSignIn(
    syncDashboardHtml,
    [
      landingHeroText,
      "Manage repository review rollout",
      "ReviewRouter is a metadata control plane",
      signedOutHomeRedirect,
    ],
    "notice=sync_requested",
    "dashboard sync notice should render landing or dashboard",
  );
  assertNotIncludes(
    syncDashboardHtml,
    "Run the worker",
    "dashboard sync notice must not expose internal worker language",
  );

  const setupSyncNoticeResponse = await fetch(
    `${baseUrl}/setup?notice=sync_requested`,
  );
  if (!setupSyncNoticeResponse.ok) {
    await fail(
      `/setup sync notice returned HTTP ${setupSyncNoticeResponse.status}`,
    );
  }
  const setupSyncNoticeHtml = await setupSyncNoticeResponse.text();
  assertIncludes(
    setupSyncNoticeHtml,
    "GitHub metadata catches up",
    "setup sync notice should use customer-facing copy",
  );
  assertNotIncludes(
    setupSyncNoticeHtml,
    "worker processes the event",
    "setup sync notice must not expose worker internals",
  );

  for (const [path, expectedLocation] of redirectChecks) {
    const response = await fetch(`${baseUrl}${path}`, { redirect: "manual" });
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      await fail(`${path} returned HTTP ${response.status}; expected redirect`);
    }
    const location = response.headers.get("location");
    if (location !== expectedLocation) {
      await fail(
        `${path} redirected to ${location ?? "missing location"}; expected ${expectedLocation}`,
      );
    }
  }

  const retiredReseedResponse = await fetch(`${baseUrl}/install/codex-reseed`, {
    redirect: "manual",
  });
  if (!retiredReseedResponse.ok) {
    await fail(
      `/install/codex-reseed returned HTTP ${retiredReseedResponse.status}`,
    );
  }
  if (retiredReseedResponse.headers.has("location")) {
    await fail("/install/codex-reseed must not redirect to a mutable script");
  }
  const retiredReseedBody = await retiredReseedResponse.text();
  assertIncludes(
    retiredReseedBody,
    "exit 1",
    "retired reseed pipe must fail instead of silently succeeding",
  );
  assertNotIncludes(
    retiredReseedBody,
    "curl",
    "retired reseed endpoint must not chain another download",
  );

  console.log(
    `Web page smoke passed for ${pages.length} pages and ${redirectChecks.length} redirects.`,
  );
} finally {
  child.kill("SIGTERM");
}

function assertIncludes(input, expected, message) {
  if (!input.includes(expected)) {
    throw new Error(`${message}: expected to find ${expected}`);
  }
}

function assertIncludesAny(input, expectedOptions, message) {
  if (!expectedOptions.some((expected) => input.includes(expected))) {
    throw new Error(
      `${message}: expected one of ${expectedOptions.join(", ")}`,
    );
  }
}

/**
 * A signed-out dashboard visit streams a redirect to the sign-in page that
 * keeps the requested dashboard view as a same-origin callback; otherwise the
 * page must render one of the expected texts.
 */
function assertDashboardOrSignedOutSignIn(
  input,
  expectedOptions,
  expectedCallbackFragment,
  message,
) {
  const location = input.match(
    /NEXT_REDIRECT;replace;(\/auth\/signin\?[^;"<]*);30\d;/,
  )?.[1];
  if (location === undefined) {
    assertIncludesAny(input, expectedOptions, message);
    return;
  }
  const url = new URL(location, "http://smoke.invalid");
  const callbackUrl = url.searchParams.get("callbackUrl");
  if (
    [...url.searchParams.keys()].join() !== "callbackUrl" ||
    callbackUrl === null ||
    !callbackUrl.startsWith("/dashboard") ||
    callbackUrl.startsWith("//") ||
    [...callbackUrl].some(
      (character) =>
        character === "\\" ||
        character.charCodeAt(0) < 32 ||
        character.charCodeAt(0) === 127,
    ) ||
    new URL(callbackUrl, "http://smoke.invalid").origin !==
      "http://smoke.invalid" ||
    !callbackUrl.includes(expectedCallbackFragment)
  ) {
    throw new Error(`${message}: unsafe or lossy sign-in redirect ${location}`);
  }
}

function assertNotIncludes(input, expected, message) {
  if (input.includes(expected)) {
    throw new Error(`${message}: unexpected ${expected}`);
  }
}
