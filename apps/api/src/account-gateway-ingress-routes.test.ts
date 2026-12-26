import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createConsumerControlClient } from "@agent-teams/account-gateway/http";
import { afterEach, expect, it } from "vitest";

const generator = readFileSync(
  new URL("../../../deploy/hetzner/apply-domain.sh", import.meta.url),
  "utf8",
);
const allowed = (/@sdk path ([^"]+)"/.exec(generator)?.[1] ?? "")
  .split(" ")
  .filter(Boolean)
  .map((path) => {
    // Caddy: a trailing "/*" matches any depth, an inner "*" one segment.
    const pattern = path
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\/\*$/, "/.*")
      .replace(/\/\*(?=\/)/g, "/[^/]+");
    return new RegExp(`^${pattern}$`);
  });

const server = createServer();
afterEach(() => new Promise((resolve) => server.close(resolve)));

// A route missing from the ingress answers 404 before the Gateway sees it, and
// workspace deletion then waits for these readbacks forever.
it("lets workspace deletion readbacks through the Gateway ingress", async () => {
  const seen: string[] = [];
  server.on("request", (request, response) => {
    request.resume();
    seen.push(request.url ?? "");
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const client = createConsumerControlClient({
    role: "consumer-control",
    origin: `http://127.0.0.1:${port}`,
    token: "fixture-control",
    timeoutMs: 5000,
  });
  await Promise.allSettled([
    client.fence({
      operationId: "fence-1",
      subjectRef: "binding-1",
      revision: 1,
    }),
    client.policyClosure("fence-1"),
    client.get("account-1"),
    client.disable("account-1", {
      operationId: "disable-1",
      expectedMetadataRevision: 1,
    }),
    client.retirement("account-1", "disable-1"),
  ]);

  expect(new Set(seen).size).toBe(5);
  expect(seen.filter((url) => !allowed.some((path) => path.test(url)))).toEqual(
    [],
  );
});
