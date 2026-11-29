import assert from "node:assert/strict";
import { open, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { clientId, origin, terminalClientId } from "./config.ts";

/** Derive a separate disposable client from the exact producer's qualified template. */
export async function writeRealm(
  producer: string,
  destination: string,
  clientSecret: string,
  password: string,
  terminalSecret: string,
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
  const terminal: unknown = realm.clients.find(
    (value: unknown) =>
      value !== null &&
      typeof value === "object" &&
      "clientId" in value &&
      value.clientId === "gettok-test-terminal",
  );
  assert.ok(
    terminal !== null &&
      typeof terminal === "object" &&
      "serviceAccountsEnabled" in terminal &&
      terminal.serviceAccountsEnabled === true &&
      "standardFlowEnabled" in terminal &&
      terminal.standardFlowEnabled === false &&
      "directAccessGrantsEnabled" in terminal &&
      terminal.directAccessGrantsEnabled === false,
  );
  assert.notEqual(terminalSecret, clientSecret);
  const content = JSON.stringify(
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
        {
          ...terminal,
          clientId: terminalClientId,
          secret: terminalSecret,
          defaultClientScopes: ["basic", "identity.closure:participate"],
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
  );
  const file = await open(destination, "wx", 0o600);
  let failure: { readonly error: unknown } | undefined;
  try {
    await file.writeFile(content);
  } catch (error) {
    failure = { error };
  }
  const closed = await Promise.allSettled([file.close()]);
  const closeResult = closed[0];
  assert.ok(closeResult !== undefined);
  if (failure !== undefined || closeResult.status === "rejected") {
    const removed = await Promise.allSettled([rm(destination)]);
    const errors = [
      ...(failure === undefined ? [] : [failure.error]),
      ...(closeResult.status === "rejected" ? [closeResult.reason] : []),
      ...removed.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      ),
    ];
    throw new AggregateError(errors, "R0 realm import was not completed");
  }
}
