import { describe, expect, it } from "vitest";
import {
  CentralClosureFailure,
  type CentralClosureAuthorityPort,
  type CentralClosurePage,
} from "../application/ports/central-closure-authority-port";
import { consumeCentralClosures } from "../application/use-cases/consume-central-closures";
import type { CentralClosureReference } from "../domain/central-session";

const reference: CentralClosureReference = {
  authorityId: "fixture-authority",
  authorityIncarnation: "fixture-incarnation",
  accountId: "00000000-0000-0000-0000-000000000001",
  closureRevision: 2n,
  participantGeneration: 1n,
  manifestVersion: 1,
};

function authority(
  participants: readonly CentralClosureReference[],
  reportRepairRequired: CentralClosureAuthorityPort["reportRepairRequired"],
  nextAfterAccountId = "",
): CentralClosureAuthorityPort {
  return {
    authorityId: reference.authorityId,
    authorityIncarnation: reference.authorityIncarnation,
    async listPending(): Promise<CentralClosurePage> {
      return { participants, nextAfterAccountId };
    },
    reportRepairRequired,
  };
}

function deferred() {
  let resolve = (): void => {
    throw new Error("Barrier is not initialized");
  };
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe("central terminal closure participation", () => {
  it("withholds the report until the local fence commit completes", async () => {
    const entered = deferred();
    const commit = deferred();
    let reports = 0;
    const work = consumeCentralClosures(
      { afterAccountId: "", signal: new AbortController().signal },
      {
        authority: authority([reference], async (observed) => {
          expect(observed).toEqual(reference);
          reports += 1;
        }),
        store: {
          async recordClosureFence() {
            entered.resolve();
            await commit.promise;
            return { recordedAt: new Date(1) };
          },
        },
      },
    );
    await entered.promise;
    expect(reports).toBe(0);
    commit.resolve();
    await expect(work).resolves.toEqual({
      reported: 1,
      nextAfterAccountId: "",
    });
    expect(reports).toBe(1);
  });

  it.each([
    {
      name: "foreign incarnation",
      second: { ...reference, authorityIncarnation: "other" },
    },
    {
      name: "unsupported manifest",
      second: { ...reference, manifestVersion: 2 },
    },
    { name: "duplicate account", second: reference },
    {
      name: "out-of-range revision",
      second: { ...reference, closureRevision: 9_223_372_036_854_775_808n },
    },
  ])(
    "rejects a later $name before mutating the first participant",
    async ({ second }) => {
      let mutations = 0;
      let reports = 0;
      await expect(
        consumeCentralClosures(
          { afterAccountId: "", signal: new AbortController().signal },
          {
            authority: authority([reference, second], async () => {
              reports += 1;
            }),
            store: {
              async recordClosureFence() {
                mutations += 1;
                return { recordedAt: new Date(1) };
              },
            },
          },
        ),
      ).rejects.toThrow();
      expect(mutations).toBe(0);
      expect(reports).toBe(0);
    },
  );

  it("rejects a cursor that skips an unprocessed account", async () => {
    let mutations = 0;
    await expect(
      consumeCentralClosures(
        { afterAccountId: "", signal: new AbortController().signal },
        {
          authority: authority(
            [reference],
            async () => undefined,
            "00000000-0000-0000-0000-000000000099",
          ),
          store: {
            async recordClosureFence() {
              mutations += 1;
              return { recordedAt: new Date(1) };
            },
          },
        },
      ),
    ).rejects.toThrow(CentralClosureFailure);
    expect(mutations).toBe(0);
  });

  it("returns no cursor after an uncertain report while preserving its committed fence", async () => {
    let fenced = false;
    const failure = new CentralClosureFailure("unavailable");
    await expect(
      consumeCentralClosures(
        { afterAccountId: "", signal: new AbortController().signal },
        {
          authority: authority([reference], async () => {
            throw failure;
          }),
          store: {
            async recordClosureFence() {
              fenced = true;
              return { recordedAt: new Date(1) };
            },
          },
        },
      ),
    ).rejects.toBe(failure);
    expect(fenced).toBe(true);
  });

  it("does not report a committed fence after caller cancellation", async () => {
    const cancellation = new AbortController();
    let reports = 0;
    await expect(
      consumeCentralClosures(
        { afterAccountId: "", signal: cancellation.signal },
        {
          authority: authority([reference], async () => {
            reports += 1;
          }),
          store: {
            async recordClosureFence() {
              cancellation.abort();
              return { recordedAt: new Date(1) };
            },
          },
        },
      ),
    ).rejects.toThrow();
    expect(reports).toBe(0);
  });
});
