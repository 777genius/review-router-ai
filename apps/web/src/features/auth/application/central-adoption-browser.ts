import { createHash, randomBytes } from "node:crypto";
import { decode, encode } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";
import type { CentralAdoptionStorePort } from "@reviewrouter/features-auth/central-session";
import type { OpenIdGitHubConnectionOAuth } from "@reviewrouter/features-auth/github-connection";
import { readBoundedRequestText } from "../../../platform/http-guards/bounded-request-body";
import { readGitHubConnectionCallback } from "./github-connection-callback";
import { centralCallbackUrl } from "./central-auth-configuration";
import type { CentralSessionAdoption } from "./central-session-request";

const salt = "reviewrouter-central-owner-adoption-v1";
const opaque = /^[A-Za-z0-9_-]{43}$/u;
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export interface CentralAdoptionConfiguration {
  readonly policy: "dual-session-control";
  readonly intentMaxAgeSeconds: number;
  readonly nativeProofMaxAgeSeconds: number;
}

export interface CentralAdoptionDependencies {
  readonly configuration: CentralAdoptionConfiguration;
  readonly store: CentralAdoptionStorePort;
  readonly oauth: Pick<OpenIdGitHubConnectionOAuth, "begin" | "proveIdentity">;
}

interface BrowserIntent {
  readonly state: string;
  readonly browser: string;
  readonly verifier: string;
  readonly deadline: number;
  readonly callbackUrl: string;
}

interface LiveIntent {
  readonly browserDigest: string;
  readonly startedAt: number;
  readonly expiresAt: number;
  readonly deadline: number;
  nativeDeadline?: number;
  nativeProof?: Promise<void>;
}

/** Both sign-ins use one browser intent and the same process's original clock. */
export class CentralAdoptionBrowser {
  private readonly cookie: string;
  private readonly secure: boolean;
  private readonly policy: CentralAdoptionConfiguration;
  private readonly pending = new Map<string, LiveIntent>();

  constructor(
    private readonly origin: string,
    private readonly secret: string,
    sessionCookie: string,
    private readonly dependencies: CentralAdoptionDependencies,
    private readonly maximumIntents = 128,
  ) {
    const policy = dependencies.configuration;
    if (
      policy.policy !== "dual-session-control" ||
      !Number.isSafeInteger(policy.intentMaxAgeSeconds) ||
      policy.intentMaxAgeSeconds < 1 ||
      policy.intentMaxAgeSeconds > 600 ||
      !Number.isSafeInteger(policy.nativeProofMaxAgeSeconds) ||
      policy.nativeProofMaxAgeSeconds < 1 ||
      policy.nativeProofMaxAgeSeconds > policy.intentMaxAgeSeconds ||
      !Number.isSafeInteger(maximumIntents) ||
      maximumIntents < 1 ||
      maximumIntents > 128
    )
      throw new Error("central_adoption_configuration_invalid");
    // NextAuth treats every cookie with the session-name prefix as a chunk.
    // The browser proof must retain its security prefix under a separate name.
    const prefix = sessionCookie.match(/^__(?:Host|Secure)-/u)?.[0] ?? "";
    this.cookie = prefix + "rr-adoption-" + sessionCookie.slice(prefix.length);
    if (this.cookie.startsWith(sessionCookie))
      throw new Error("central_adoption_configuration_invalid");
    this.secure = new URL(origin).protocol === "https:";
    this.policy = Object.freeze({ ...policy });
  }

  private live(entry: LiveIntent): boolean {
    return (
      Date.now() >= entry.startedAt &&
      Date.now() < entry.expiresAt &&
      performance.now() < (entry.nativeDeadline ?? entry.deadline)
    );
  }

  private sweep(): void {
    for (const [key, entry] of this.pending)
      if (!this.live(entry)) this.pending.delete(key);
  }

  private redirect(
    result: "ready" | "unavailable",
    callbackUrl = this.origin + "/dashboard",
    intentDigest?: string,
  ): NextResponse {
    const url = new URL("/auth/signin", this.origin);
    url.searchParams.set("adoption", result);
    url.searchParams.set("callbackUrl", callbackUrl);
    if (intentDigest !== undefined)
      url.searchParams.set("adoptionIntent", intentDigest);
    const response = NextResponse.redirect(url, 303);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  }

  discard(intentDigest: string): void {
    this.pending.delete(intentDigest);
    // A late response cannot know whether another tab replaced the shared
    // cookie. Let it expire or be replaced; it has no authority without this entry.
  }

  private async read(request: NextRequest): Promise<BrowserIntent> {
    const token = request.cookies.get(this.cookie)?.value;
    if (token === undefined || token.length > 4_096)
      throw new Error("central_adoption_intent_unavailable");
    const data = await decode({ token, secret: this.secret, salt });
    if (
      data?.purpose !== salt ||
      typeof data.state !== "string" ||
      !opaque.test(data.state) ||
      typeof data.browser !== "string" ||
      !opaque.test(data.browser) ||
      typeof data.verifier !== "string" ||
      !/^[A-Za-z0-9_-]{43,128}$/u.test(data.verifier) ||
      typeof data.deadline !== "number" ||
      !Number.isSafeInteger(data.deadline) ||
      data.deadline <= Date.now() ||
      typeof data.callbackUrl !== "string" ||
      data.callbackUrl.length > 1_024 ||
      centralCallbackUrl(data.callbackUrl, this.origin) !== data.callbackUrl
    )
      throw new Error("central_adoption_intent_unavailable");
    return {
      state: data.state,
      browser: data.browser,
      verifier: data.verifier,
      deadline: data.deadline,
      callbackUrl: data.callbackUrl,
    };
  }

  async admission(
    request: NextRequest,
    expectedIntentDigest: string,
  ): Promise<CentralSessionAdoption> {
    const intent = await this.read(request);
    const reference = {
      intentDigest: digest(intent.state),
      browserDigest: digest(intent.browser),
    };
    if (reference.intentDigest !== expectedIntentDigest)
      throw new Error("central_adoption_intent_mismatch");
    const entry = this.pending.get(reference.intentDigest);
    const valid = () =>
      entry !== undefined &&
      this.pending.get(reference.intentDigest) === entry &&
      entry.nativeDeadline !== undefined &&
      entry.browserDigest === reference.browserDigest &&
      this.live(entry);
    if (
      !valid() ||
      (await this.dependencies.store.readAdoption(reference)) === null ||
      !valid()
    )
      throw new Error("central_adoption_native_proof_required");
    return { store: this.dependencies.store, reference, valid };
  }

  async begin(request: NextRequest): Promise<Response> {
    if (
      request.method !== "POST" ||
      request.headers.get("origin") !== this.origin ||
      (request.headers.has("sec-fetch-site") &&
        request.headers.get("sec-fetch-site") !== "same-origin")
    )
      return new Response(null, { status: 400 });
    let key: string | undefined;
    let callbackUrl = this.origin + "/dashboard";
    try {
      const form = new URLSearchParams(
        await readBoundedRequestText(request, 4_096),
      );
      if (
        form.getAll("callbackUrl").length > 1 ||
        [...form.keys()].some((key) => key !== "callbackUrl")
      )
        throw new Error("central_adoption_destination_invalid");
      const proposedUrl = centralCallbackUrl(
        form.get("callbackUrl") ?? "/dashboard",
        this.origin,
      );
      if (proposedUrl.length <= 1_024) callbackUrl = proposedUrl;
      this.sweep();
      if (this.pending.size >= this.maximumIntents)
        throw new Error("central_adoption_capacity");
      const start = this.dependencies.oauth.begin();
      if (!opaque.test(start.state))
        throw new Error("central_adoption_state_invalid");
      const browser = randomBytes(32).toString("base64url");
      const maxAge = this.policy.intentMaxAgeSeconds;
      const startedAt = Date.now();
      const deadline = startedAt + maxAge * 1_000;
      const proposedKey = digest(start.state);
      if (this.pending.has(proposedKey))
        throw new Error("central_adoption_state_invalid");
      key = proposedKey;
      const entry: LiveIntent = {
        browserDigest: digest(browser),
        startedAt,
        expiresAt: deadline,
        deadline: performance.now() + maxAge * 1_000,
      };
      this.pending.set(key, entry);
      const token = await encode({
        secret: this.secret,
        salt,
        maxAge,
        token: {
          purpose: salt,
          state: start.state,
          browser,
          verifier: start.verifier,
          deadline,
          callbackUrl,
        },
      });
      await this.dependencies.store.beginAdoption({
        intentDigest: digest(start.state),
        browserDigest: digest(browser),
        expiresAt: new Date(deadline),
      });
      if (!this.live(entry)) throw new Error("central_adoption_expired");
      const response = NextResponse.redirect(start.authorizationUrl, 303);
      response.cookies.set(this.cookie, token, {
        httpOnly: true,
        secure: this.secure,
        sameSite: "lax",
        path: "/",
        maxAge,
      });
      response.headers.set("Cache-Control", "no-store");
      response.headers.set("Referrer-Policy", "no-referrer");
      return response;
    } catch {
      if (key !== undefined) this.discard(key);
      return this.redirect("unavailable", callbackUrl);
    }
  }

  async callback(request: NextRequest): Promise<Response> {
    let owned: { key: string; entry: LiveIntent } | undefined;
    let callbackUrl = this.origin + "/dashboard";
    try {
      const intent = await this.read(request);
      callbackUrl = intent.callbackUrl;
      const callback = readGitHubConnectionCallback(request);
      const key = digest(intent.state);
      const entry = this.pending.get(key);
      if (
        callback.state !== intent.state ||
        entry === undefined ||
        entry.browserDigest !== digest(intent.browser)
      )
        throw new Error("central_adoption_native_proof_required");
      if (!this.live(entry)) {
        this.discard(key);
        throw new Error("central_adoption_native_proof_required");
      }
      if (entry.nativeDeadline !== undefined)
        return this.redirect("ready", callbackUrl, key);
      if (entry.nativeProof === undefined) {
        owned = { key, entry };
        if (callback.result.kind !== "code")
          throw new Error("central_adoption_native_proof_required");
        entry.nativeProof = this.prove(intent, callback.result, entry);
      }
      await entry.nativeProof;
      if (this.pending.get(key) !== entry || !this.live(entry))
        throw new Error("central_adoption_native_proof_required");
      return this.redirect("ready", callbackUrl, key);
    } catch {
      if (owned !== undefined && this.pending.get(owned.key) === owned.entry)
        this.discard(owned.key);
      return this.redirect("unavailable", callbackUrl);
    }
  }

  private async prove(
    intent: BrowserIntent,
    result: { readonly code: string; readonly issuer?: string },
    entry: LiveIntent,
  ): Promise<void> {
    const startedAt = Date.now();
    const startedMonotonic = performance.now();
    const maxAgeMs = this.policy.nativeProofMaxAgeSeconds * 1_000;
    const proof = await this.dependencies.oauth.proveIdentity({
      state: intent.state,
      code: result.code,
      verifier: intent.verifier,
      ...(result.issuer === undefined ? {} : { issuer: result.issuer }),
    });
    if (
      performance.now() - startedMonotonic >= maxAgeMs ||
      Date.now() < startedAt ||
      !this.live(entry)
    )
      throw new Error("central_adoption_native_proof_expired");
    await this.dependencies.store.proveNativeAdoption({
      intentDigest: digest(intent.state),
      browserDigest: digest(intent.browser),
      githubUserId: proof.githubUserId,
      proofStartedAt: new Date(startedAt),
      proofExpiresAt: new Date(Math.min(intent.deadline, startedAt + maxAgeMs)),
    });
    entry.nativeDeadline = Math.min(
      entry.deadline,
      startedMonotonic + maxAgeMs,
    );
  }
}
