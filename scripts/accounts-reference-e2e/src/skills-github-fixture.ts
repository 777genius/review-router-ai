import { createServer } from "node:http";
import { generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { once } from "node:events";
export const SKILLS_MANAGER_EXTERNAL_ID = "910000000003";
export const SKILLS_AUTHORIZATION_APP_SLUG = "rr-e2e-skills-app";
export async function startSkillsGitHubFixture(
  options: {
    readonly read?: (path: string) => Promise<{
      readonly status: number;
      readonly body: unknown;
      readonly headers?: Readonly<Record<string, string>>;
    } | null>;
    readonly readPermissions?: Readonly<Record<string, "read">>;
    readonly readRepositoryIds?: readonly number[];
  } = {},
) {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privateKey = pair.privateKey
    .export({ type: "pkcs8", format: "pem" })
    .toString();
  const token = `rr-e2e-installation-${randomBytes(20).toString("hex")}`;
  const requests: {
    method: string;
    path: string;
    tokenRequest?: Record<string, unknown>;
    bodyChunks?: number;
  }[] = [];
  const server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const entry: (typeof requests)[number] = {
      method: request.method ?? "",
      path,
    };
    requests.push(entry);
    const json = (
      status: number,
      value: unknown,
      headers: Readonly<Record<string, string>> = {},
    ) => {
      response.writeHead(status, {
        ...headers,
        "content-type": "application/json",
      });
      response.end(JSON.stringify(value));
    };
    if (
      request.method === "POST" &&
      /^\/app\/installations\/\d+\/access_tokens$/.test(path)
    ) {
      const jwt = request.headers.authorization?.replace(/^bearer /i, "") ?? "";
      const [header, payload, signature] = jwt.split(".");
      let claims: { iss?: string; exp?: number } = {};
      try {
        claims = JSON.parse(Buffer.from(payload ?? "", "base64url").toString());
      } catch {
        /* refuse below */
      }
      if (
        !header ||
        !payload ||
        !signature ||
        claims.iss !== "990001" ||
        !claims.exp ||
        claims.exp < Date.now() / 1000 ||
        !verify(
          "RSA-SHA256",
          Buffer.from(`${header}.${payload}`),
          pair.publicKey,
          Buffer.from(signature, "base64url"),
        )
      )
        return json(401, { message: "Invalid fixture App JWT" });
      let body = "";
      try {
        for await (const chunk of request.iterator({
          destroyOnReturn: false,
        })) {
          entry.bodyChunks = (entry.bodyChunks ?? 0) + 1;
          body += String(chunk);
          if (body.length > 4096)
            return json(
              422,
              { message: "Fixture token request too large" },
              { connection: "close" },
            );
        }
      } catch {
        if (request.destroyed) return;
        return json(422, { message: "Incomplete fixture token request" });
      }
      let requested: Record<string, unknown>;
      try {
        const parsed: unknown = body ? JSON.parse(body) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
          throw new Error("shape");
        requested = parsed as Record<string, unknown>;
      } catch {
        return json(422, { message: "Invalid fixture token request" });
      }
      const allowedPermissions: Readonly<Record<string, "read">> =
        options.readPermissions ?? { metadata: "read", contents: "read" };
      const repositoryIds = requested.repository_ids;
      const permissions = requested.permissions;
      if (
        (repositoryIds !== undefined ||
          options.readRepositoryIds !== undefined) &&
        (!Array.isArray(repositoryIds) ||
          (options.readRepositoryIds !== undefined &&
            (repositoryIds.length !== options.readRepositoryIds.length ||
              new Set(repositoryIds).size !== repositoryIds.length)) ||
          repositoryIds.length === 0 ||
          !repositoryIds.every(
            (id: unknown) =>
              typeof id === "number" &&
              Number.isSafeInteger(id) &&
              id > 0 &&
              (options.readRepositoryIds === undefined ||
                options.readRepositoryIds.includes(id)),
          ))
      ) {
        return json(422, { message: "Wrong fixture repository scope" });
      }
      if (
        (permissions !== undefined || options.readPermissions !== undefined) &&
        (!permissions ||
          typeof permissions !== "object" ||
          Array.isArray(permissions) ||
          (options.readPermissions !== undefined &&
            Object.keys(permissions).length !==
              Object.keys(allowedPermissions).length) ||
          Object.entries(permissions).some(
            ([name, access]) =>
              access !== "read" || allowedPermissions[name] !== "read",
          ))
      ) {
        return json(422, { message: "Wrong fixture permission scope" });
      }
      // Record only the non-secret scope fields, never arbitrary request bodies.
      entry.tokenRequest = {
        repository_ids: repositoryIds,
        permissions,
      };
      return json(201, {
        token,
        expires_at: new Date(Date.now() + 3600000).toISOString(),
        permissions:
          permissions === undefined
            ? allowedPermissions
            : { ...permissions, metadata: "read" },
        ...(Array.isArray(repositoryIds)
          ? { repositories: repositoryIds.map((id: number) => ({ id })) }
          : {}),
        repository_selection: "selected",
      });
    }
    if (
      request.method === "GET" &&
      /^\/repos\/rr-e2e-org-alpha\/skills-project-001\/collaborators\/rr-e2e-foreign-person\/permission$/.test(
        path,
      )
    ) {
      if (
        request.headers.authorization !== `token ${token}` &&
        request.headers.authorization !== `Bearer ${token}`
      )
        return json(401, { message: "Wrong fixture installation token" });
      return json(200, {
        permission: "write",
        role_name: "write",
        user: {
          id: Number(SKILLS_MANAGER_EXTERNAL_ID),
          login: "rr-e2e-foreign-person",
        },
      });
    }
    if (request.method === "GET" && options.read) {
      if (
        request.headers.authorization !== `token ${token}` &&
        request.headers.authorization !== `Bearer ${token}`
      )
        return json(401, { message: "Wrong fixture installation token" });
      try {
        const result = await options.read(request.url ?? "/");
        if (result) return json(result.status, result.body, result.headers);
      } catch {
        return json(500, { message: "Read fixture unavailable" });
      }
    }
    json(404, { message: "No fixture permission" });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("skills_github_fixture_address");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    privateKey,
    requests,
    async stop() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
