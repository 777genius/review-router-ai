import { gitLabDotCom } from "@reviewrouter/shared/scm";
import { webcrypto } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { readEncryptedGitLabPublisherCredential } from "./gitlab-encrypted-publisher-credential";

const key = Buffer.alloc(32, 7);
const token = "glpat-synthetic-only";
const filename = "reviewrouter-publisher-123-57-81.json";

async function fixture(
  options: {
    readonly files?: readonly { id: number; name: string }[];
    readonly ciphertextKey?: Buffer;
    readonly accountId?: string;
    readonly nextPage?: string;
  } = {},
) {
  const iv = Buffer.alloc(12, 3);
  const aes = await webcrypto.subtle.importKey(
    "raw",
    options.ciphertextKey ?? key,
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const ciphertext = await webcrypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(
        `reviewrouter.gitlab.publisher.v1\n123\n${options.accountId ?? "57"}\n81`,
      ),
    },
    aes,
    new TextEncoder().encode(token),
  );
  const envelope = {
    version: 1,
    projectId: "123",
    accountId: options.accountId ?? "57",
    tokenId: "81",
    iv: iv.toString("base64url"),
    ciphertext: Buffer.from(ciphertext).toString("base64url"),
  };
  const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const href = String(url);
    if (href.endsWith("/secure_files?per_page=100&page=1"))
      return new Response(
        JSON.stringify(options.files ?? [{ id: 11, name: filename }]),
        {
          status: 200,
          headers: options.nextPage ? { "x-next-page": options.nextPage } : {},
        },
      );
    if (href.endsWith("/secure_files/11/download"))
      return Response.json(envelope);
    if (href.endsWith("/personal_access_tokens/self"))
      return Response.json({
        id: 81,
        user_id: 57,
        active: true,
        revoked: false,
        scopes: ["api"],
        expires_at: "2030-01-01",
      });
    throw new Error("unexpected_fetch");
  }) as unknown as typeof fetch;
  return {
    input: {
      projectId: "123",
      accountId: "57",
      jobToken: "ci-job-token",
      key: key.toString("base64url"),
      now: new Date("2026-12-14T00:00:00Z"),
      instance: gitLabDotCom(fetchImpl),
    },
    fetchImpl,
  };
}

describe("readEncryptedGitLabPublisherCredential", () => {
  it("decrypts one bound credential and validates its actual GitLab identity", async () => {
    const f = await fixture();
    await expect(readEncryptedGitLabPublisherCredential(f.input)).resolves.toBe(
      token,
    );
    expect(f.fetchImpl).toHaveBeenCalledTimes(3);
  });

  it.each([
    { files: [], error: "repair_required" },
    {
      files: [
        { id: 11, name: filename },
        { id: 12, name: "reviewrouter-publisher-123-57-82.json" },
      ],
      error: "repair_required",
    },
    {
      files: [
        { id: 11, name: filename },
        { id: 12, name: "reviewrouter-publisher-lock-123-57" },
      ],
      error: "repair_required",
    },
    { nextPage: "2", error: "list_incomplete" },
    { ciphertextKey: Buffer.alloc(32, 8), error: "invalid" },
    { accountId: "58", error: "invalid" },
  ])("fails closed for $error", async ({ error, ...options }) => {
    const f = await fixture(options);
    await expect(
      readEncryptedGitLabPublisherCredential(f.input),
    ).rejects.toThrow(`gitlab_encrypted_publisher_${error}`);
    expect(f.fetchImpl).not.toHaveBeenCalledWith(
      expect.stringContaining("/personal_access_tokens/self"),
      expect.anything(),
    );
  });
});
