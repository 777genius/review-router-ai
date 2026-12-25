import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, get, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPublicAddressPolicy } from "./address-policy";
import {
  createGuardedFetch,
  createGuardedHttpsAgent,
  type ResolveAddresses,
} from "./guarded-fetch";
import { parsePublicHttpsUrl } from "./public-url";

const publicAddress = createPublicAddressPolicy({
  deniedCidrs: ["93.184.216.0/24", "2606:4700:10::1"],
});

describe("public address policy", () => {
  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.31.0.1",
    "192.168.1.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::a00:1",
    "fc00::1",
    "fe80::1",
    "ff02::1",
    "2002:7f00:1::",
    "2001::1",
    // our own addresses
    "93.184.216.34",
    "2606:4700:10::1",
  ])("blocks %s", (address) => {
    expect(publicAddress(address)).toBe(false);
  });

  it("allows public addresses and rejects a malformed denylist", () => {
    expect(publicAddress("8.8.8.8")).toBe(true);
    expect(publicAddress("2606:4700:4700::1111")).toBe(true);
    expect(() =>
      createPublicAddressPolicy({ deniedCidrs: ["10.0.0.0/0"] }),
    ).toThrow();
    expect(() =>
      createPublicAddressPolicy({ deniedCidrs: ["example.com"] }),
    ).toThrow();
  });
});

describe("public URL", () => {
  it.each([
    "http://gitlab.acme.com",
    "https://gitlab.acme.com:8443",
    "https://user:pass@gitlab.acme.com",
    "https://127.0.0.1",
    "https://2130706433",
    "https://0x7f.1",
    "https://[::1]",
    "https://localhost",
    "https://gitlab.acme.com.",
  ])("refuses %s", (url) => {
    expect(() => parsePublicHttpsUrl(url)).toThrow("safe_outbound_url_invalid");
  });
});

describe("guarded https agent", () => {
  // The predicate allows everything: the refusal must not depend on it.
  const agent = createGuardedHttpsAgent({ isAddressAllowed: () => true });

  it.each([
    "https://127.0.0.1/",
    "https://169.254.169.254/",
    "https://[::1]/",
    "https://gitlab.example.test:8443/",
  ])("refuses to connect to %s", (url) => {
    expect(() => get(url, { agent })).toThrow("safe_outbound_url_invalid");
  });
});

describe("guarded fetch", () => {
  let directory: string;
  let server: Server;
  let ca: string;
  let requests = 0;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "safe-outbound-"));
    const key = join(directory, "key.pem");
    const cert = join(directory, "cert.pem");
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-newkey", "ec", "-pkeyopt"],
        ...["ec_paramgen_curve:prime256v1", "-nodes", "-days", "1"],
        ...["-subj", "/CN=gitlab.example.test"],
        ...["-addext", "subjectAltName=DNS:gitlab.example.test"],
        ...["-keyout", key, "-out", cert],
      ],
      { stdio: "ignore" },
    );
    ca = readFileSync(cert, "utf8");
    server = createServer({ key: readFileSync(key), cert: ca }, (req, res) => {
      requests += 1;
      if (req.url === "/redirect") {
        res.writeHead(302, { location: "https://other.example.test/x" });
        res.end();
      } else if (req.url === "/huge") {
        res.writeHead(200, { "content-encoding": "gzip" });
        res.end(gzipSync(Buffer.alloc(64 * 1024)));
      } else res.end("ok");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  });

  afterAll(() => {
    server.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const guarded = (resolve: ResolveAddresses) =>
    createGuardedFetch({
      // Loopback stands in for the public host of the local server.
      isAddressAllowed: (address) => address === "127.0.0.1",
      resolve,
      maxResponseBytes: 1024,
      testConnect: { port: (server.address() as AddressInfo).port, ca },
    });
  const answer =
    (...addresses: string[]): ResolveAddresses =>
    (_host, callback) =>
      callback(
        null,
        addresses.map((address) => ({ address, family: 4 })),
      );

  it("refuses a mixed public and private answer before sending", async () => {
    const before = requests;
    await expect(
      guarded(answer("127.0.0.1", "10.0.0.1"))("https://gitlab.example.test/"),
    ).rejects.toMatchObject({
      code: "address_blocked",
      raisedBeforeRequestSent: true,
    });
    expect(requests).toBe(before);
  });

  it("checks every connection, so a rebound name is refused", async () => {
    let calls = 0;
    const fetchGuarded = guarded((_host, callback) => {
      calls += 1;
      callback(null, [
        { address: calls === 1 ? "127.0.0.1" : "10.0.0.1", family: 4 },
      ]);
    });
    const first = await fetchGuarded("https://gitlab.example.test/");
    expect(await first.text()).toBe("ok");
    await expect(
      fetchGuarded("https://gitlab.example.test/"),
    ).rejects.toMatchObject({ code: "address_blocked" });
  });

  it("refuses redirects and reports the other origin", async () => {
    await expect(
      guarded(answer("127.0.0.1"))("https://gitlab.example.test/redirect"),
    ).rejects.toMatchObject({
      code: "redirect_refused",
      redirectOrigin: "https://other.example.test",
    });
  });

  it("caps the decoded response size", async () => {
    const response = await guarded(answer("127.0.0.1"))(
      "https://gitlab.example.test/huge",
    );
    await expect(response.text()).rejects.toMatchObject({
      code: "response_too_large",
    });
  });
});
