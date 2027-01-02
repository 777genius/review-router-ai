import {
  GitLabInstanceError,
  registerGitLabInstanceApp,
  resolveUserGitLabInstance,
  gitLabInstanceId,
} from "@reviewrouter/features-gitlab-integration";
import { RateLimitExceededError } from "@reviewrouter/features-rate-limits";
import { getPrisma } from "../../../../platform/database/prisma";
import { readBoundedRequestText } from "../../../../platform/http-guards/bounded-request-body";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/server";
import { resolveReviewRouterPublicWebUrl } from "../../../workflow-provisioning/server";
import { assertDashboardSignedInMutationActor } from "../../../workspace-access/server";
import {
  createGitLabInstanceFetch,
  gitLabInstancesConfiguration,
  PrismaGitLabInstanceRegistry,
  findGitLabInstanceApp,
  gitLabInstanceCallbackUrl,
} from "../server/gitlab-instance-registry";

import { registerGitLabPersonalApp } from "../../application/register-gitlab-personal-app";
import { createGitLabAppRegistrationStore } from "../server/gitlab-personal-app-registration-store";

const manualFields = ["url", "clientId", "clientSecret"] as const;

function redirect(params: Record<string, string>): Response {
  const location = new URL(
    "/setup/gitlab/instance",
    resolveReviewRouterPublicWebUrl(),
  );
  location.searchParams.set("method", "oauth");
  for (const [key, value] of Object.entries(params))
    location.searchParams.set(key, value);
  return new Response(null, {
    status: 303,
    headers: {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      Location: location.href,
    },
  });
}

async function readForm(request: Request): Promise<URLSearchParams> {
  if (
    request.headers.get("origin") !== resolveReviewRouterPublicWebUrl() ||
    request.headers.get("content-type")?.split(";")[0]?.trim() !==
      "application/x-www-form-urlencoded" ||
    (request.headers.has("sec-fetch-site") &&
      request.headers.get("sec-fetch-site") !== "same-origin")
  )
    throw new Error("gitlab_instance_request_refused");
  const body = new URLSearchParams(
    await readBoundedRequestText(request, 4_096),
  );
  const fields = body.has("registration")
    ? [
        "url",
        "registration",
        "token",
        ...(body.get("registration") === "reconcile" &&
        body.has("recoveryClientId")
          ? ["recoveryClientId"]
          : []),
      ]
    : manualFields;
  if (
    body.has("registration") &&
    !["create", "reconcile"].includes(body.get("registration") ?? "")
  )
    throw new Error("gitlab_instance_request_refused");
  if (
    [...body.keys()].length !== fields.length ||
    fields.some((field) => body.getAll(field).length !== 1)
  )
    throw new Error("gitlab_instance_request_refused");
  return body;
}

/** Registers the signed-in user's OAuth app on their own GitLab. */
export async function handleGitLabInstanceAppPost(
  request: Request,
): Promise<Response> {
  if (process.env.REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED !== "1")
    return new Response(null, { status: 404 });
  let url = "";
  try {
    const form = await readForm(request);
    url = form.get("url")!.slice(0, 2_048);
    const actor = await assertDashboardSignedInMutationActor();
    const configuration = gitLabInstancesConfiguration(actor.userId);
    if (configuration === null) return new Response(null, { status: 404 });
    const prisma = getPrisma();
    const fetchImpl = createGitLabInstanceFetch(configuration);
    if (form.has("registration")) {
      await createDashboardRateLimitPolicy(
        prisma,
      ).assertGitLabInstanceCheckAllowed({ userId: actor.userId });
      const instance = await resolveUserGitLabInstance(url, fetchImpl);
      const instanceId = gitLabInstanceId(instance.baseUrl);
      url = instance.baseUrl;
      const existing = await findGitLabInstanceApp(prisma, {
        instanceId,
        userId: actor.userId,
      });
      if (existing) return redirect({ url, result: "registration_existing" });
      const result = await registerGitLabPersonalApp(
        {
          baseUrl: url,
          callbackUrl: gitLabInstanceCallbackUrl(url),
          token: form.get("token")!,
          ...(form.has("recoveryClientId")
            ? { recoveryClientId: form.get("recoveryClientId")! }
            : {}),
          action: form.get("registration") as "create" | "reconcile",
        },
        {
          fetch: fetchImpl,
          store: createGitLabAppRegistrationStore(prisma, {
            instanceId,
            baseUrl: url,
            ownerUserId: actor.userId,
          }),
          assertEnabled: () => {
            if (gitLabInstancesConfiguration(actor.userId) === null)
              throw new Error("gitlab_registration_disabled");
          },
        },
      );
      return redirect({ url, result });
    }
    const saved = await registerGitLabInstanceApp(
      {
        url,
        ownerUserId: actor.userId,
        clientId: form.get("clientId")!,
        clientSecret: form.get("clientSecret")!,
      },
      {
        resolveInstance: async (value) => {
          await createDashboardRateLimitPolicy(
            prisma,
          ).assertGitLabInstanceCheckAllowed({ userId: actor.userId });
          return resolveUserGitLabInstance(value, fetchImpl);
        },
        registry: new PrismaGitLabInstanceRegistry(prisma),
      },
    );
    return redirect({ url: saved.baseUrl, result: "saved" });
  } catch (error) {
    // Only codes of our own leave the server: no provider or database text.
    if (error instanceof GitLabInstanceError)
      return redirect({
        url: error.canonicalBaseUrl ?? url,
        result: error.code,
      });
    return redirect({
      url,
      result:
        error instanceof RateLimitExceededError
          ? "rate_limited"
          : "unavailable",
    });
  }
}
