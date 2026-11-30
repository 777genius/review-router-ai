/**
 * Joined real GitLab TEST entrypoint for the existing actual Web process owner.
 * It runs after the real Web cases and before lifecycle suspension. The caller
 * owns shared services, the finite run deadline, cleanup and artifact sealing.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import type { Pool } from "pg";
import {
  gitLabProductCases,
  gitLabProtocolCases,
  gitLabScreenshots,
} from "./gitlab-profile.ts";
import type { GitLabOAuthFixture } from "./gitlab-fixture.ts";
import { exerciseGitLabProductBrowser } from "./gitlab-product-browser.ts";
import { exerciseGitLabProviderProtocol } from "./gitlab-provider-protocol.ts";

export const realGitLabCases = [
  ...gitLabProductCases,
  ...gitLabProtocolCases,
] as const;

export interface RealGitLabObservations {
  readonly cases: readonly string[];
  readonly nativeProvider: true;
  readonly productCallbacks: 3;
  readonly originalCentralSessionsPreserved: 4;
  readonly screenshots: readonly string[];
  readonly providerTraffic: "owned-loopback-native-service";
  readonly providerRoutesMocked: false;
  readonly aiReviewExecuted: false;
  readonly productionActivation: false;
}

/** Execute the closed eight-case profile without selecting production policy. */
export async function exerciseRealGitLabOAuth(input: {
  readonly fixture: GitLabOAuthFixture;
  readonly browser: Browser;
  readonly database: Pool;
  readonly screens: string;
  readonly signal: AbortSignal;
  readonly complete: (name: (typeof realGitLabCases)[number]) => void;
}): Promise<RealGitLabObservations> {
  const cases: string[] = [];
  /** Preserve completed-case order while forwarding only fixed public names. */
  const complete = (name: (typeof realGitLabCases)[number]): void => {
    assert.equal(name, realGitLabCases[cases.length]);
    cases.push(name);
    input.complete(name);
  };
  const product = await exerciseGitLabProductBrowser({ ...input, complete });
  assert.deepEqual(product.cases, [...gitLabProductCases]);
  const native = await exerciseGitLabProviderProtocol({
    fixture: input.fixture,
    browser: input.browser,
    signal: input.signal,
    complete,
  });
  assert.deepEqual(native.cases, [...gitLabProtocolCases]);
  await input.fixture.assertRunning();
  input.signal.throwIfAborted();
  assert.deepEqual(cases, [...realGitLabCases]);
  for (const name of gitLabScreenshots) {
    const bytes = await readFile(join(input.screens, name));
    assert.ok(
      bytes.length >= 33 && bytes.length <= 8_388_608,
      "gitlab_fixture_png_size",
    );
    assert.deepEqual(
      bytes.subarray(0, 8),
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    );
    assert.equal(bytes.toString("ascii", 12, 16), "IHDR");
    assert.ok(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0);
  }
  return {
    cases,
    nativeProvider: true,
    productCallbacks: 3,
    originalCentralSessionsPreserved: 4,
    screenshots: [...gitLabScreenshots],
    providerTraffic: "owned-loopback-native-service",
    providerRoutesMocked: false,
    aiReviewExecuted: false,
    productionActivation: false,
  };
}
