import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { Issuer } from "openid-client";
import { describe, expect, it } from "vitest";
import { OpenIdGitLabConnectionOAuth } from "../infrastructure/gitlab/openid-gitlab-connection-oauth";

describe("GitLab read-only product OAuth transport", () => {
  it.each([
    "valid",
    "valid-api",
    "api-downgrade",
    "wrong-scope",
    "wrong-owner",
    "wrong-client",
    "wrong-state",
  ] as const)(
    "checks the PKCE exchange and provider grant facts: %s",
    async (scenario) => {
      let challenge = "";
      let tokenCalls = 0;
      const server = createServer((request, response) => {
        void (async () => {
          const send = (value: unknown, status = 200) => {
            response.writeHead(status, { "content-type": "application/json" });
            response.end(JSON.stringify(value));
          };
          if (request.url === "/oauth/token") {
            tokenCalls++;
            let body = "";
            for await (const chunk of request) body += String(chunk);
            const form = new URLSearchParams(body);
            if (
              form.get("code") !== "TEST_code" ||
              form.get("client_id") !== "TEST_client" ||
              form.get("client_secret") !== "TEST_secret" ||
              createHash("sha256")
                .update(form.get("code_verifier") ?? "")
                .digest("base64url") !== challenge
            ) {
              return send({ error: "invalid_grant" }, 400);
            }
            return send({
              access_token: "TEST_access",
              refresh_token: "TEST_refresh",
              token_type: "bearer",
              expires_in: 7200,
            });
          }
          if (
            !/^bearer TEST_access$/i.test(request.headers.authorization ?? "")
          ) {
            return send({ error: "unauthorized" }, 401);
          }
          if (request.url === "/oauth/token/info") {
            return send({
              resource_owner_id: 42,
              expires_in: 7200,
              scope: [
                scenario === "wrong-scope" || scenario === "valid-api"
                  ? "api"
                  : "read_api",
              ],
              application: {
                uid: scenario === "wrong-client" ? "other" : "TEST_client",
              },
            });
          }
          if (request.url === "/api/v4/user") {
            return send({
              id: scenario === "wrong-owner" ? 43 : 42,
              username: "test-user",
            });
          }
          return send({}, 404);
        })().catch(() => response.destroy());
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      try {
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("fixture");
        const origin = `http://127.0.0.1:${address.port}`;
        const configuration = {
          sourceBaseUrl: "https://gitlab.com" as const,
          clientId: "TEST_client",
          callbackUrl:
            "https://reviewrouter.example/api/connections/gitlab/callback",
        };
        const oauth = new OpenIdGitLabConnectionOAuth(
          configuration,
          "TEST_secret",
          {
            resourceOrigin: origin,
            issuer: new Issuer({
              issuer: origin,
              authorization_endpoint: origin + "/oauth/authorize",
              token_endpoint: origin + "/oauth/token",
            }),
          },
        );
        const requestedScope =
          scenario === "valid-api" || scenario === "api-downgrade"
            ? "api"
            : "read_api";
        const start = oauth.begin(requestedScope);
        const url = new URL(start.authorizationUrl);
        challenge = url.searchParams.get("code_challenge") ?? "";
        expect(url.searchParams.get("scope")).toBe(requestedScope);
        expect(url.searchParams.get("code_challenge_method")).toBe("S256");
        expect(url.searchParams.get("state")).toBe(start.state);
        expect(url.searchParams.has("client_secret")).toBe(false);
        const grant = oauth.exchange({
          code: "TEST_code",
          state: scenario === "wrong-state" ? "other" : start.state,
          claim: {
            configuration,
            state: start.state,
            verifier: start.verifier,
            scope: requestedScope,
          },
        });
        if (scenario === "valid" || scenario === "valid-api") {
          await expect(grant).resolves.toMatchObject({
            sourceBaseUrl: "https://gitlab.com",
            externalUserId: "42",
            login: "test-user",
            scope: requestedScope,
            accessToken: "TEST_access",
            refreshToken: "TEST_refresh",
          });
        } else {
          await expect(grant).rejects.toThrow(
            scenario === "wrong-state"
              ? "gitlab_connection_intent_unavailable"
              : "gitlab_connection_provider_unavailable",
          );
        }
        expect(tokenCalls).toBe(scenario === "wrong-state" ? 0 : 1);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  );
  it.each([
    ["a refused connection", null, "gitlab_connection_refresh_not_sent"],
    ["an error answer", 500, "gitlab_connection_provider_unavailable"],
  ] as const)("classifies a refresh that hit %s", async (_, status, code) => {
    const server = createServer((_request, response) =>
      response.writeHead(status ?? 500).end(),
    );
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("fixture");
    const origin = `http://127.0.0.1:${address.port}`;
    const close = () =>
      new Promise<void>((resolve) => server.close(() => resolve()));
    if (status === null) await close();
    try {
      const oauth = new OpenIdGitLabConnectionOAuth(
        {
          sourceBaseUrl: "https://gitlab.com",
          clientId: "TEST_client",
          callbackUrl:
            "https://reviewrouter.example/api/connections/gitlab/callback",
        },
        "TEST_secret",
        {
          issuer: new Issuer({
            issuer: origin,
            token_endpoint: origin + "/oauth/token",
          }),
        },
      );
      await expect(
        oauth.refresh({
          kind: "refresh",
          scope: "api",
          authorizationId: "a",
          revision: 1,
          attemptId: "b",
          externalUserId: "42",
          refreshToken: "TEST_refresh",
        }),
      ).rejects.toThrow(code);
    } finally {
      if (status !== null) await close();
    }
  });
});
