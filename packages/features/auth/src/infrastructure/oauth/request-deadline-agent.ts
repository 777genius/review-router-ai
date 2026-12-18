import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import { performance } from "node:perf_hooks";

/** One private connection owns the request deadline, including response reads. */
export function requestDeadlineAgent(url: URL, timeoutMs: number): HttpAgent {
  const expiresAt = performance.now() + timeoutMs;
  const agent: HttpAgent =
    url.protocol === "https:"
      ? new HttpsAgent({ keepAlive: false })
      : new HttpAgent({ keepAlive: false });
  const createConnection = agent.createConnection.bind(agent);
  agent.createConnection = (options, callback) => {
    // The public native HTTP/HTTPS agents synchronously return their socket.
    const socket = createConnection(options, callback);
    if (socket === null || socket === undefined)
      throw new Error("oauth_connection_unavailable");
    const deadline = setTimeout(
      () => socket.destroy(new Error("oauth_connection_deadline")),
      Math.max(0, expiresAt - performance.now()),
    );
    deadline.unref();
    socket.once("close", () => clearTimeout(deadline));
    return socket;
  };
  return agent;
}
