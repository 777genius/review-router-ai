import assert from "node:assert/strict";
import { lstat, readFile } from "node:fs/promises";

const markers = Object.freeze({
  statusRequest: "RR_R5_LIFECYCLE_STATUS_REQUEST",
  ackWithheld: "RR_R5_LIFECYCLE_ACK_WITHHELD",
  ackConfirmed: "RR_R5_LIFECYCLE_ACK_CONFIRMED",
});

export type LifecycleMarkerCounts = Readonly<
  Record<keyof typeof markers, number>
>;

/** Only fixed TEST labels cross the worker's existing owned private log channel. */
export async function writeLifecycleMarker(
  kind: keyof typeof markers,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    process.stdout.write(markers[kind] + "\n", (error) => {
      if (error) reject(new Error("TEST lifecycle marker write failed"));
      else resolve();
    });
  });
}

/** Read one already owned process log; never return its contents or arbitrary error values. */
export async function readLifecycleMarkerCounts(
  path: string,
): Promise<LifecycleMarkerCounts> {
  const stat = await lstat(path);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1_048_576);
  const raw = await readFile(path, "utf8");
  assert.ok(Buffer.byteLength(raw) <= 1_048_576);
  const lines = raw.split("\n");
  const count = (marker: string): number =>
    lines.filter((line) => line === marker).length;
  return Object.freeze({
    statusRequest: count(markers.statusRequest),
    ackWithheld: count(markers.ackWithheld),
    ackConfirmed: count(markers.ackConfirmed),
  });
}
