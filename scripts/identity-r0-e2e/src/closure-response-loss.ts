import assert from "node:assert/strict";
import {
  createServer,
  request,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { Socket } from "node:net";
import { identityOrigin } from "./config.ts";

const service = "/identity.v1.IdentityClosureService/";

async function bytes(message: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const value of message) {
    const part: unknown = value;
    assert.ok(Buffer.isBuffer(part));
    size += part.byteLength;
    assert.ok(size <= 16_384, "R5 relay body exceeds its bound");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** Lose one real committed response, after independent public/local readback. */
export async function loseClosureResponse(
  verifyCommitted: () => Promise<void>,
  signal: AbortSignal,
): Promise<{
  readonly origin: string;
  observed(): {
    readonly reports: number;
    readonly committedBeforeLoss: boolean;
  };
  close(): Promise<void>;
}> {
  const interruption = new AbortController();
  const sockets = new Set<Socket>();
  const active = new Set<Promise<void>>();
  let reports = 0;
  let committedBeforeLoss = false;
  let failure: unknown;
  const observe = (socket: Socket): void => {
    sockets.add(socket);
    socket.once("close", () => {
      sockets.delete(socket);
    });
  };
  const forward = async (
    incoming: IncomingMessage,
    outgoing: ServerResponse,
  ): Promise<void> => {
    assert.equal(incoming.method, "POST");
    assert.ok(
      [
        "ListPendingClosures",
        "ListRepairRequiredClosures",
        "ReportClosure",
      ].some((name) => incoming.url === service + name),
    );
    assert.ok(typeof incoming.headers.authorization === "string");
    const report = incoming.url === service + "ReportClosure";
    if (report) {
      reports += 1;
      assert.equal(reports, 1, "Only the first actual report may be lost");
    }
    const payload = await bytes(incoming);
    const target = new URL(incoming.url ?? "", identityOrigin);
    const upstream = request(target, {
      method: "POST",
      agent: false,
      headers: { ...incoming.headers, host: target.host },
      signal: AbortSignal.any([
        signal,
        interruption.signal,
        AbortSignal.timeout(5_000),
      ]),
    });
    upstream.once("socket", observe);
    const response = new Promise<IncomingMessage>((resolve, reject) => {
      upstream.once("response", resolve);
      upstream.once("error", reject);
    });
    upstream.end(payload);
    const actual = await response;
    const body = await bytes(actual);
    if (report) {
      assert.equal(
        actual.statusCode,
        200,
        "The upstream report must complete successfully",
      );
      assert.ok(body.length > 0);
      // The body remains opaque. Exact typed public repair readback and the
      // committed local fence establish the outcome, not a fabricated ACK.
      await verifyCommitted();
      assert.equal(outgoing.headersSent, false);
      assert.equal(outgoing.writableEnded, false);
      committedBeforeLoss = true;
      outgoing.destroy();
    } else {
      assert.ok(actual.statusCode !== undefined);
      outgoing.writeHead(actual.statusCode, actual.headers);
      await new Promise<void>((resolve) => {
        outgoing.end(body, resolve);
      });
    }
  };
  const server = createServer((incoming, outgoing) => {
    const work = forward(incoming, outgoing).catch((error: unknown) => {
      failure ??= error;
      outgoing.destroy();
    });
    active.add(work);
    void work.finally(() => {
      active.delete(work);
    });
  });
  server.on("connection", observe);
  server.requestTimeout = 5_000;
  server.headersTimeout = 5_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return {
    origin: "http://127.0.0.1:" + String(address.port),
    observed: () => ({ reports, committedBeforeLoss }),
    async close() {
      interruption.abort();
      const drained = [...sockets].map(
        (socket) =>
          new Promise<void>((resolve) => {
            if (socket.closed) resolve();
            else
              socket.once("close", () => {
                resolve();
              });
          }),
      );
      const stopped = new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
      server.closeAllConnections();
      for (const socket of sockets) socket.destroy();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all([stopped, ...drained, ...active]),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              reject(new Error("R5 response-loss relay did not drain"));
            }, 5_000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      if (failure !== undefined) throw failure;
    },
  };
}
