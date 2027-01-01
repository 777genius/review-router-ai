import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { multiFixture } from "./test-fixtures/related-target-multilane-fixture";

const sha = (v: string | Uint8Array) =>
  createHash("sha256").update(v).digest("hex");
describe("multi-lane related target effect verification", () => {
  it("requires matching persisted OCR V2 and Codex V3 when an attested mixed policy is provided", async () => {
    const f = await multiFixture(false, true);
    expect(await f.verify()).toBe(true);
    const codex = f.observations.get("obs-2") as { providerKind: string };
    codex.providerKind = "ocr";
    expect(await f.verify()).toBe(false);
    codex.providerKind = "codex";
    const lease = f.leases.get("lease-2") as {
      preparedManifestCanonicalJson: string;
    };
    lease.preparedManifestCanonicalJson =
      lease.preparedManifestCanonicalJson.replace(
        '"manifestVersion":3',
        '"manifestVersion":2',
      );
    expect(await f.verify()).toBe(false);
  });
  it("accepts the canonical two-vote envelope produced by the real engine", async () => {
    const vector = JSON.parse(
      readFileSync(
        new URL(
          "./test-fixtures/r01-engine-projection-v1.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as { canonicalJson: string; projectionHash: string };
    const f = await multiFixture();
    expect(sha(vector.canonicalJson)).toBe(vector.projectionHash);
    (f.permit as { projectionHash: string }).projectionHash =
      vector.projectionHash;
    (
      f.snapshot.artifact as {
        projectionHash: string;
        projectionEnvelopeJson: string;
      }
    ).projectionHash = vector.projectionHash;
    (
      f.snapshot.artifact as { projectionEnvelopeJson: string }
    ).projectionEnvelopeJson = vector.canonicalJson;
    expect(await f.verify()).toBe(true);
  });
  it("accepts an engine envelope combining a recurring issue and a distinct new finding", async () => {
    const vector = JSON.parse(
      readFileSync(
        new URL(
          "./test-fixtures/r01-engine-projection-v1-three.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as { canonicalJson: string; projectionHash: string };
    const f = await multiFixture(true);
    f.setMinimum(1);
    expect(sha(vector.canonicalJson)).toBe(vector.projectionHash);
    (f.permit as { projectionHash: string }).projectionHash =
      vector.projectionHash;
    (
      f.snapshot.artifact as {
        projectionHash: string;
        projectionEnvelopeJson: string;
      }
    ).projectionHash = vector.projectionHash;
    (
      f.snapshot.artifact as { projectionEnvelopeJson: string }
    ).projectionEnvelopeJson = vector.canonicalJson;
    expect(await f.verify()).toBe(true);
  });
  it("combines two distinct votes into one existing thread and rejects a fresh human edit", async () => {
    const f = await multiFixture();
    expect(await f.verify()).toBe(true);
    f.setEdited(true);
    expect(await f.verify()).toBe(false);
  });
  it("rejects split occurrences for one target", async () => {
    const f = await multiFixture();
    const first = f.projection.occurrences[0]!;
    f.projection.occurrences = [
      {
        ...first,
        sourceFindingIds: [first.sourceFindingIds[0]!],
        observationIds: ["obs-1"],
      },
      {
        ...first,
        sourceFindingIds: [first.sourceFindingIds[1]!],
        observationIds: ["obs-2"],
      },
    ];
    f.update();
    expect(await f.verify()).toBe(false);
  });
});
