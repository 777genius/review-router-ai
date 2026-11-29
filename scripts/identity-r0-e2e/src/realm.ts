import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { clientId, origin } from "./config.ts";

/** Derive a separate disposable client from the exact producer's qualified template. */
export async function writeRealm(
  producer: string,
  destination: string,
  clientSecret: string,
  password: string,
): Promise<void> {
  const realm: unknown = JSON.parse(
    await readFile(join(producer, "deploy/keycloak/realm-test.json"), "utf8"),
  );
  assert.ok(
    realm !== null &&
      typeof realm === "object" &&
      "realm" in realm &&
      realm.realm === "identity-test",
  );
  assert.ok("clients" in realm && Array.isArray(realm.clients));
  const template: unknown = realm.clients.find(
    (value: unknown) =>
      value !== null &&
      typeof value === "object" &&
      "clientId" in value &&
      value.clientId === "gettok-test-bff",
  );
  assert.ok(template !== null && typeof template === "object");
  assert.ok(
    "attributes" in template &&
      template.attributes !== null &&
      typeof template.attributes === "object",
  );
  assert.ok(
    "pkce.code.challenge.method" in template.attributes &&
      template.attributes["pkce.code.challenge.method"] === "S256",
  );
  await writeFile(
    destination,
    JSON.stringify(
      {
        ...realm,
        realm: "identity-r0-test",
        clients: [
          {
            ...template,
            clientId,
            secret: clientSecret,
            redirectUris: [`${origin}/api/auth/callback/keycloak`],
            defaultClientScopes: ["basic", "profile", "identity.resolve:self"],
            optionalClientScopes: [],
          },
        ],
        users: [
          {
            username: "fixture-r0",
            enabled: true,
            email: "fixture-r0@example.invalid",
            emailVerified: true,
            firstName: "Fixture",
            lastName: "R0",
            requiredActions: [],
            credentials: [
              { type: "password", value: password, temporary: false },
            ],
          },
        ],
      },
      null,
      2,
    ),
    { flag: "wx", mode: 0o600 },
  );
}
