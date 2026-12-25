import {
  GitLabMergeRequestGateway,
  InstanceGitLabCiIdTokenVerifier,
  InstanceGitLabMergeRequestGateway,
  JoseGitLabCiIdTokenVerifier,
} from "@reviewrouter/features-gitlab-integration";
import { gitLabDotCom, gitLabInstance } from "@reviewrouter/shared/scm";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";

const a = "https://gitlab.a.example";
const b = "https://gitlab.b.example";

describe("GitLab instance isolation", () => {
  it("trusts only registered issuers with their own keys and keeps the operator token home", async () => {
    const own = await generateKeyPair("RS256");
    const other = await generateKeyPair("RS256");
    const jwks = { keys: [await exportJWK(own.publicKey)] };
    const otherJwks = { keys: [await exportJWK(other.publicKey)] };
    const jwksFetch = vi.fn<typeof fetch>(async (url) =>
      Response.json(String(url).startsWith(a) ? jwks : otherJwks),
    );
    const verifier = new InstanceGitLabCiIdTokenVerifier(
      new JoseGitLabCiIdTokenVerifier(),
      { baseUrls: async () => [a, b], fetch: jwksFetch },
    );
    const verify = async (iss: string) =>
      verifier.verify({
        audience: "reviewrouter",
        token: await new SignJWT({
          namespace_id: "1",
          namespace_path: "team",
          project_id: "7",
          project_path: "team/app",
          user_id: "2",
          user_login: "dev",
          pipeline_id: "3",
          pipeline_source: "api",
          job_id: "4",
          ref: "main",
          ref_type: "branch",
          sha: "a".repeat(40),
        })
          .setProtectedHeader({ alg: "RS256" })
          .setIssuer(iss)
          .setSubject("job")
          .setAudience("reviewrouter")
          .setExpirationTime("5m")
          .sign(own.privateKey),
      });

    await expect(verify("https://unknown.example")).rejects.toThrow(
      "gitlab_ci_issuer_unknown",
    );
    expect(jwksFetch).not.toHaveBeenCalled();
    await expect(verify(a)).resolves.toMatchObject({ iss: a });
    // A key of one instance never signs for another.
    await expect(verify(b)).rejects.toThrow();

    const requests = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 404 }),
    );
    const gateway = new InstanceGitLabMergeRequestGateway({
      homeBaseUrl: gitLabDotCom().baseUrl,
      home: new GitLabMergeRequestGateway({
        token: "operator-token",
        instance: gitLabDotCom(requests),
      }),
      instance: (baseUrl) => gitLabInstance(baseUrl, requests),
    });
    const read = { sourceBaseUrl: a, projectId: "7", mergeRequestIid: "1" };
    await expect(gateway.getMergeRequest(read)).rejects.toThrow(
      "gitlab_job_token_required",
    );
    expect(requests).not.toHaveBeenCalled();
    await expect(
      gateway.getMergeRequest({ ...read, jobToken: "job", jobId: "4" }),
    ).rejects.toThrow("gitlab_api_error_404");
    expect(requests.mock.calls[0]![0]).toBe(`${a}/api/v4/job`);
    expect(JSON.stringify(requests.mock.calls)).not.toContain("operator-token");
  });
});
