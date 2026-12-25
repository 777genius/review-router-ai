import {
  generateSealedSecretKey,
  openSealedSecret,
  sealSecret,
} from "@reviewrouter/shared";
import { describe, expect, it, vi } from "vitest";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const projectId = "42",
  accountId = "57",
  oldTokenId = "81",
  newTokenId = "82";
const oldName = `reviewrouter-publisher-${projectId}-${accountId}-${oldTokenId}.json`;
const newName = `reviewrouter-publisher-${projectId}-${accountId}-${newTokenId}.json`;
const aad = (id: string) =>
  `reviewrouter.gitlab.publisher.v1\n${projectId}\n${accountId}\n${id}`;

async function fixture(failure?: "duplicate" | "lost-delete" | "wrong-owner") {
  const key = generateSealedSecretKey();
  const sealed = await sealSecret({
    key,
    plaintext: "old-test-token",
    associatedData: aad(oldTokenId),
  });
  const files = new Map<number, { name: string; content: string }>([
    [
      901,
      {
        name: oldName,
        content: JSON.stringify({
          version: 1,
          projectId,
          accountId,
          tokenId: oldTokenId,
          ...sealed,
        }),
      },
    ],
  ]);
  const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const href = String(url);
    const method = init?.method ?? "GET";
    if (href.endsWith("/personal_access_tokens/self")) {
      expect(new Headers(init?.headers).get("PRIVATE-TOKEN")).toBe(
        "new-test-token",
      );
      return Response.json({
        id: 82,
        user_id: failure === "wrong-owner" ? 58 : 57,
        active: true,
        revoked: false,
        scopes: ["api"],
        expires_at: "2030-02-01",
      });
    }
    if (href.endsWith("/variables/REVIEWROUTER_GITLAB_TOKEN"))
      return new Response(null, { status: 404 });
    if (href.endsWith("/variables/REVIEWROUTER_GITLAB_CREDENTIAL_KEY"))
      return Response.json({
        key: "REVIEWROUTER_GITLAB_CREDENTIAL_KEY",
        value: key,
        environment_scope: "*",
        masked: true,
        protected: false,
        raw: true,
        variable_type: "env_var",
      });
    if (href.endsWith("/secure_files?per_page=100&page=1"))
      return Response.json(
        [...files].map(([id, file]) => ({ id, name: file.name })),
      );
    const download = /\/secure_files\/(\d+)\/download$/u.exec(href);
    if (download)
      return new Response(files.get(Number(download[1]))?.content ?? "", {
        status: 200,
      });
    if (href.endsWith("/secure_files") && method === "POST") {
      const form = init!.body as FormData;
      const name = String(form.get("name"));
      const content = await (form.get("file") as Blob).text();
      expect(content).not.toContain("new-test-token");
      files.set(902, { name, content });
      if (failure === "duplicate") files.set(903, { name, content });
      const hash = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(content),
      );
      const checksum = Array.from(new Uint8Array(hash), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      return Response.json(
        { id: 902, name, checksum_algorithm: "sha256", checksum },
        { status: 201 },
      );
    }
    if (href.endsWith("/secure_files/901") && method === "DELETE") {
      if (failure === "lost-delete") {
        files.delete(901);
        throw new Error("lost provider response");
      }
      files.delete(901);
      return new Response(null, { status: 204 });
    }
    throw new Error("unexpected_request");
  });
  return {
    key,
    files,
    fetchImpl,
    gateway: new GitLabInstallationGateway({
      token: "human-oauth-secret",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl as unknown as typeof fetch),
    }),
  };
}
const input = {
  projectId,
  accountId,
  oldTokenId,
  newTokenId,
  newToken: "new-test-token",
  now: new Date("2030-01-01T00:00:00Z"),
};

describe("encrypted publisher replacement", () => {
  it("writes a new encrypted credential before removing the recorded old file", async () => {
    const f = await fixture();
    await f.gateway.replaceEncryptedProjectPublisher(input);
    expect([...f.files.keys()]).toEqual([902]);
    const saved = f.files.get(902)!;
    expect(saved.name).toBe(newName);
    const envelope = JSON.parse(saved.content);
    expect(
      await openSealedSecret({
        key: f.key,
        sealed: envelope,
        associatedData: aad(newTokenId),
      }),
    ).toBe(input.newToken);
    const writes = f.fetchImpl.mock.calls.filter(
      ([, init]) => init?.method !== "GET",
    );
    expect(writes.map(([, init]) => init?.method)).toEqual(["POST", "DELETE"]);
  });
  it("does not remove the old file if GitLab permits duplicate names", async () => {
    const f = await fixture("duplicate");
    await expect(
      f.gateway.replaceEncryptedProjectPublisher(input),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
    expect(f.files.has(901)).toBe(true);
    expect(
      f.fetchImpl.mock.calls.some(([, init]) => init?.method === "DELETE"),
    ).toBe(false);
  });
  it("refuses a replacement belonging to a different account before writing", async () => {
    const f = await fixture("wrong-owner");
    await expect(
      f.gateway.replaceEncryptedProjectPublisher(input),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
    expect([...f.files.keys()]).toEqual([901]);
    expect(
      f.fetchImpl.mock.calls.some(
        ([, init]) => init?.method === "POST" || init?.method === "DELETE",
      ),
    ).toBe(false);
  });
  it("does not replay a delete whose outcome is unknown", async () => {
    const f = await fixture("lost-delete");
    await expect(
      f.gateway.replaceEncryptedProjectPublisher(input),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
    expect(
      f.fetchImpl.mock.calls.filter(([, init]) => init?.method === "DELETE"),
    ).toHaveLength(1);
    expect(f.files.has(902)).toBe(true);
  });
});
