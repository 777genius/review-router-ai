import { webcrypto } from "node:crypto";

const api = "https://gitlab.com/api/v4";
const idPattern = /^[1-9][0-9]{0,15}$/u;

/** Read a single managed ciphertext with the job token; never return the key. */
export async function readEncryptedGitLabPublisherCredential(input: {
  readonly projectId: string;
  readonly accountId: string;
  readonly jobToken: string;
  readonly key: string;
  readonly fetchImpl: typeof fetch;
  readonly now: Date;
}): Promise<string> {
  if (
    !idPattern.test(input.projectId) ||
    !Number.isSafeInteger(Number(input.projectId)) ||
    !idPattern.test(input.accountId) ||
    !Number.isSafeInteger(Number(input.accountId)) ||
    !input.jobToken ||
    input.jobToken.length > 4096 ||
    !Number.isFinite(input.now.getTime())
  )
    throw new Error("gitlab_encrypted_publisher_identity_invalid");
  const keyBytes = decode(input.key, 32);
  const prefix = `reviewrouter-publisher-${input.projectId}-${input.accountId}-`;
  const lock = `reviewrouter-publisher-lock-${input.projectId}-${input.accountId}`;
  const base = `${api}/projects/${input.projectId}/secure_files`;
  const jobHeaders = {
    "JOB-TOKEN": input.jobToken,
    accept: "application/json",
  };
  const list = await request(
    input.fetchImpl,
    `${base}?per_page=100&page=1`,
    jobHeaders,
  );
  if (list.headers.get("x-next-page")?.trim())
    throw new Error("gitlab_encrypted_publisher_list_incomplete");
  const files = (await list.json()) as unknown;
  if (!Array.isArray(files) || files.length > 100)
    throw new Error("gitlab_encrypted_publisher_list_invalid");
  const candidates: { id: number; tokenId: string }[] = [];
  for (const file of files) {
    if (!file || typeof file !== "object")
      throw new Error("gitlab_encrypted_publisher_list_invalid");
    const row = file as Record<string, unknown>;
    if (
      typeof row.name !== "string" ||
      !Number.isSafeInteger(row.id) ||
      Number(row.id) <= 0
    )
      throw new Error("gitlab_encrypted_publisher_list_invalid");
    if (row.name === lock)
      throw new Error("gitlab_encrypted_publisher_repair_required");
    if (!row.name.startsWith(prefix)) continue;
    const suffix = row.name.slice(prefix.length);
    const match = /^([1-9][0-9]{0,15})\.json$/u.exec(suffix);
    if (
      !match ||
      !Number.isSafeInteger(Number(match[1])) ||
      !Number.isSafeInteger(row.id) ||
      Number(row.id) <= 0
    )
      throw new Error("gitlab_encrypted_publisher_list_invalid");
    candidates.push({ id: Number(row.id), tokenId: match[1]! });
  }
  if (candidates.length !== 1)
    throw new Error("gitlab_encrypted_publisher_repair_required");
  const candidate = candidates[0]!;
  const response = await request(
    input.fetchImpl,
    `${base}/${candidate.id}/download`,
    jobHeaders,
  );
  const raw = await response.text();
  if (raw.length > 65_536)
    throw new Error("gitlab_encrypted_publisher_invalid");
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("gitlab_encrypted_publisher_invalid");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("gitlab_encrypted_publisher_invalid");
  const envelope = value as Record<string, unknown>;
  if (
    Object.keys(envelope).sort().join(",") !==
      "accountId,ciphertext,iv,projectId,tokenId,version" ||
    envelope.version !== 1 ||
    envelope.projectId !== input.projectId ||
    envelope.accountId !== input.accountId ||
    envelope.tokenId !== candidate.tokenId ||
    typeof envelope.iv !== "string" ||
    typeof envelope.ciphertext !== "string"
  )
    throw new Error("gitlab_encrypted_publisher_invalid");
  const iv = decode(envelope.iv, 12);
  const ciphertext = decode(envelope.ciphertext);
  if (ciphertext.length < 17 || ciphertext.length > 32_768)
    throw new Error("gitlab_encrypted_publisher_invalid");
  let token: string;
  try {
    const key = await webcrypto.subtle.importKey(
      "raw",
      keyBytes,
      "AES-GCM",
      false,
      ["decrypt"],
    );
    const plain = await webcrypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode(
          `reviewrouter.gitlab.publisher.v1\n${input.projectId}\n${input.accountId}\n${candidate.tokenId}`,
        ),
      },
      key,
      ciphertext,
    );
    token = new TextDecoder("utf-8", { fatal: true }).decode(plain);
  } catch {
    throw new Error("gitlab_encrypted_publisher_invalid");
  }
  if (!token || token !== token.trim() || token.length > 16_384)
    throw new Error("gitlab_encrypted_publisher_invalid");
  const selfResponse = await request(
    input.fetchImpl,
    `${api}/personal_access_tokens/self`,
    {
      "PRIVATE-TOKEN": token,
      accept: "application/json",
    },
  );
  const self = (await selfResponse.json()) as Record<string, unknown>;
  if (
    !self ||
    String(self.id) !== candidate.tokenId ||
    String(self.user_id) !== input.accountId ||
    self.active !== true ||
    self.revoked !== false ||
    !Array.isArray(self.scopes) ||
    self.scopes.length !== 1 ||
    self.scopes[0] !== "api" ||
    typeof self.expires_at !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(self.expires_at)
  )
    throw new Error("gitlab_encrypted_publisher_identity_invalid");
  const expiry = new Date(`${self.expires_at}T00:00:00.000Z`);
  if (
    !Number.isFinite(expiry.getTime()) ||
    expiry.toISOString().slice(0, 10) !== self.expires_at ||
    expiry.getTime() <= input.now.getTime()
  )
    throw new Error("gitlab_encrypted_publisher_expired");
  return token;
}

function decode(value: string, length?: number): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/u.test(value) || value.length > 65_536)
    throw new Error("gitlab_encrypted_publisher_invalid");
  const bytes = Buffer.from(value, "base64url");
  if (
    bytes.toString("base64url") !== value ||
    (length !== undefined && bytes.length !== length)
  )
    throw new Error("gitlab_encrypted_publisher_invalid");
  return Uint8Array.from(bytes);
}

async function request(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error("gitlab_encrypted_publisher_unavailable");
  }
  if (!response.ok) throw new Error("gitlab_encrypted_publisher_unavailable");
  return response;
}
