import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual, promisify } from "node:util";
import * as gateway from "@agent-teams/account-gateway/contracts";

const exec = promisify(execFile);
const models = ["openai/gpt-5.4-mini", "openai/gpt-5.4-nano"];
const profileId = "openrouter-openai-responses-apikey-v1";

export async function makeRepository(root: string) {
  const directory = path.join(root, "repository");
  await mkdir(directory);
  const git = async (...args: string[]) =>
    (await exec("/usr/bin/git", ["-C", directory, ...args])).stdout.trim();
  await git("init", "-b", "main");
  await writeFile(
    path.join(directory, "tax.js"),
    "export const total = price;\n",
  );
  const commit = async () => {
    await git("add", ".");
    await git(
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-m",
      "disposable fixture",
    );
  };
  await commit();
  const baseSha = await git("rev-parse", "HEAD");
  await writeFile(
    path.join(directory, "tax.js"),
    "export const total = price + taxRatePercent;\n",
  );
  await commit();
  const headSha = await git("rev-parse", "HEAD");
  return {
    directory,
    baseSha,
    mergeBaseSha: baseSha,
    headSha,
    headTreeSha: await git("rev-parse", "HEAD^{tree}"),
    patch: await git("diff", baseSha, headSha, "--", "tax.js"),
  };
}

export async function nativeGateway(
  options: {
    requestDelayMs?: number;
    slowFirstRequestMs?: number;
    closeDelayMs?: number;
  } = {},
) {
  const accounts = new Map<string, gateway.Account>();
  const operations = new Map<string, gateway.Operation>();
  const executions = new Map<
    string,
    {
      intent: gateway.Prepare;
      admission: gateway.Admission;
      bearer: string;
      closed: boolean;
      active: number;
      dispatched: number;
      preparedAt: number;
      closedAt?: number;
    }
  >();
  const requests = new Map<
    string,
    {
      executionRef: string;
      requestRef: string;
      model: string;
      admission: gateway.Admission;
      completed: boolean;
      startedAt: number;
      completedAt: number | undefined;
    }
  >();
  const preparations: gateway.Prepare[] = [],
    requestModels: string[] = [],
    closes: string[] = [],
    calls: string[] = [];
  const requestSettings: { model: string; effort: string | undefined }[] = [];
  const closeAttempts: Array<{
    startedAt: number;
    acknowledgedAt: number | undefined;
  }> = [];
  const modelReads: gateway.AccountModelsRequest[] = [];
  let active = 0,
    maxActive = 0;
  const shutdown = new AbortController();
  const handlers = new Set<Promise<unknown>>();
  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    try {
      shutdown.signal.throwIfAborted();
      calls.push(`${request.method} ${request.url}`);
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const raw = Buffer.concat(chunks).toString();
      const body = raw ? JSON.parse(raw) : undefined;
      const json = (status: number, value: unknown) =>
        response
          .writeHead(status, { "content-type": "application/json" })
          .end(JSON.stringify(value));
      const deny = (status: number, code: string) =>
        json(status, {
          code,
          traceRef: "synthetic-gateway-denial",
          effect: "not_dispatched",
          retry: { kind: "never" },
        });
      const control =
        request.headers.authorization === "Bearer disposable-multi-control";
      const account = /^\/v1\/accounts\/([^/]+)$/.exec(request.url ?? "");
      if (account) {
        if (!control) return deny(401, "unauthenticated");
        json(200, accounts.get(decodeURIComponent(account[1]!)));
        return;
      }
      if (
        request.method === "POST" &&
        request.url === "/v1/account-models/read"
      ) {
        if (!control) return deny(401, "unauthenticated");
        const parsed = gateway.accountModelsRequest.safeParse(body);
        if (!parsed.success) return deny(400, "invalid_request");
        const selection = parsed.data;
        const selected = accounts.get(selection.accountRef);
        if (
          !selected ||
          selected.state !== "active" ||
          selected.accountRef !== selection.accountRef ||
          selected.ownerRef !== selection.ownerRef ||
          selected.profileId !== profileId ||
          selection.profileId !== profileId ||
          selected.authorizationEpoch !== selection.expectedAuthorizationEpoch
        )
          return deny(403, "forbidden");
        modelReads.push(selection);
        const fetchedAt = Date.now();
        json(
          200,
          gateway.accountModels.parse({
            status: "snapshot",
            source: "openrouter",
            physicalGeneration: `multi-generation-${selected.accountRef}`,
            principalVersion: `multi-principal-${selected.accountRef}`,
            fetchedAt: new Date(fetchedAt).toISOString(),
            expiresAt: new Date(fetchedAt + 300000).toISOString(),
            models: models.map((modelId) => ({
              modelId,
              reasoning: { allowed: ["medium", "high"], default: "medium" },
              fast: null,
              tools: { allowed: ["function"], default: "function" },
            })),
          }),
        );
        return;
      }
      const operation = /^\/v1\/operations\/([^/]+)$/.exec(request.url ?? "");
      if (operation) {
        if (!control) return deny(401, "unauthenticated");
        const result = operations.get(decodeURIComponent(operation[1]!));
        json(
          result ? 200 : 404,
          result ?? {
            code: "not_found",
            traceRef: "synthetic-absent-operation",
            effect: "not_dispatched",
            retry: { kind: "never" },
          },
        );
        return;
      }
      if (request.url === "/internal/v1/run-access") {
        if (!control) return deny(401, "unauthenticated");
        const intent = gateway.prepare.parse(body);
        if (
          intent.accountRefs.length !== 1 ||
          accounts.get(intent.accountRefs[0]!)?.state !== "active"
        )
          return deny(403, "forbidden");
        let prepared = operations.get(intent.operationId);
        if (!prepared) {
          preparations.push(intent);
          prepared = {
            operationRef: intent.operationId,
            state: "applied",
            result: {
              kind: "execution",
              executionRef: `multi-execution-${preparations.length}`,
              accountRef: intent.accountRefs[0]!,
              authorizationEpoch: 7,
              deadline: intent.deadline,
              state: "active",
            },
          };
          operations.set(intent.operationId, prepared);
        }
        if (
          prepared.state !== "applied" ||
          prepared.result?.kind !== "execution"
        )
          throw new Error("synthetic_preparation_result_invalid");
        const executionRef = prepared.result.executionRef;
        const admission = gateway.admission.parse({
          invocationRef: intent.invocationRef,
          attemptRef: intent.attemptRef,
          accountRef: intent.accountRefs[0],
          authorizationEpoch: 7,
          subjectRef: intent.subjectRef,
          policyRevision: intent.policyRevision,
          bindingRevision: intent.bindingRevision,
          profileId: intent.profileId,
          limits: intent.limits,
          expiresAt: intent.deadline,
        });
        const existing = executions.get(executionRef);
        if (existing && !isDeepStrictEqual(existing.intent, intent))
          return deny(409, "conflict");
        const selected = existing ?? {
          intent,
          admission,
          bearer: `synthetic-execution-capability-${preparations.length}`,
          closed: false,
          active: 0,
          dispatched: 0,
          preparedAt: performance.now(),
        };
        executions.set(executionRef, selected);
        json(200, {
          operation: prepared,
          bearer: selected.bearer,
          admission: selected.admission,
        });
        return;
      }
      const execution = /^\/v1\/executions\/([^/]+)\/(requests|close)$/.exec(
        request.url ?? "",
      );
      const selected = execution ? executions.get(execution[1]!) : undefined;
      if (execution && !selected) return deny(404, "not_found");
      if (
        selected &&
        request.headers.authorization !== `Bearer ${selected.bearer}`
      )
        return deny(401, "unauthenticated");
      if (execution?.[2] === "close") {
        const attempt = {
          startedAt: performance.now(),
          acknowledgedAt: undefined as number | undefined,
        };
        closeAttempts.push(attempt);
        // Server-side ACK write timing, not proof of remote receipt or custody.
        response.once("finish", () => {
          if (!shutdown.signal.aborted)
            attempt.acknowledgedAt = performance.now();
        });
        if (options.closeDelayMs)
          await delay(options.closeDelayMs, undefined, {
            signal: shutdown.signal,
          });
        shutdown.signal.throwIfAborted();
        selected!.closed = true;
        selected!.closedAt = performance.now();
        closes.push(execution[1]!);
        json(200, { operationRef: body.operationId, state: "applied" });
        return;
      }
      if (execution?.[2] === "requests") {
        const admission = gateway.admission.parse(
          JSON.parse(String(request.headers["x-gateway-admission"])),
        );
        if (
          selected!.closed ||
          !isDeepStrictEqual(admission, selected!.admission)
        )
          return deny(403, "forbidden");
        if (
          selected!.active >= selected!.intent.limits.concurrency ||
          selected!.dispatched >= selected!.intent.limits.requests
        )
          return deny(429, "admission_limited");
        const requestRef = gateway.reference.parse(
          request.headers["x-gateway-request-id"],
        );
        if (requests.has(requestRef)) return deny(409, "conflict");
        const observed = {
          executionRef: execution[1]!,
          requestRef,
          model: String(body.model),
          admission,
          completed: false,
          startedAt: performance.now(),
          completedAt: undefined as number | undefined,
        };
        requests.set(requestRef, observed);
        selected!.active++;
        selected!.dispatched++;
        requestModels.push(body.model);
        const responseId = `response-${requestModels.length}`;
        requestSettings.push({
          model: body.model,
          effort: body.reasoning?.effort,
        });
        active++;
        maxActive = Math.max(maxActive, active);
        try {
          const slow = requests.size === 1 && options.slowFirstRequestMs;
          if (slow) {
            response.writeHead(200, {
              "content-type": "text/event-stream",
              "x-gateway-request-ref": requestRef,
            });
            response.write(
              'event: response.created\ndata: {"type":"response.created"}\n\n',
            );
          }
          await delay(slow || options.requestDelayMs || 250, undefined, {
            signal: shutdown.signal,
          });
          shutdown.signal.throwIfAborted();
          observed.completed = true;
          observed.completedAt = performance.now();
          if (!slow)
            response.writeHead(200, {
              "content-type": "text/event-stream",
              "x-gateway-request-ref": String(
                request.headers["x-gateway-request-id"],
              ),
            });
          response.end(
            `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { id: responseId, status: "completed", model: body.model, output: [], usage: { input_tokens: 11, output_tokens: 7, total_tokens: 18 } } })}\n\n`,
          );
        } finally {
          active--;
          selected!.active--;
        }
        return;
      }
      const status = /^\/v1\/executions\/([^/]+)\/requests\/([^/]+)$/.exec(
        request.url ?? "",
      );
      if (request.method === "GET" && status) {
        const execution = executions.get(status[1]!);
        if (!execution) return deny(404, "not_found");
        if (request.headers.authorization !== `Bearer ${execution.bearer}`)
          return deny(401, "unauthenticated");
        const observed = requests.get(status[2]!);
        if (!observed || observed.executionRef !== status[1])
          return deny(404, "not_found");
        json(200, {
          requestRef: observed.requestRef,
          status: observed.completed ? "completed" : "pending",
          effect: observed.completed ? "completed" : "dispatch_started",
        });
        return;
      }
      json(404, { error: "synthetic_route_missing" });
    } catch (error) {
      if (shutdown.signal.aborted || response.destroyed) return;
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end(String(error));
    }
  };
  const server = createServer((request, response) => {
    const task = handle(request, response);
    handlers.add(task);
    void task.then(
      () => handlers.delete(task),
      () => handlers.delete(task),
    );
  });
  let closing: Promise<void> | undefined;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    accounts,
    executions,
    requests,
    preparations,
    requestModels,
    requestSettings,
    modelReads,
    closes,
    closeAttempts,
    calls,
    get maxActive() {
      return maxActive;
    },
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      (closing ??= (async () => {
        // Stop accepting first, then release every delayed handler before returning.
        const closed = new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
        shutdown.abort();
        server.closeAllConnections();
        const results = await Promise.allSettled([closed, ...handlers]);
        const failed = results.find((result) => result.status === "rejected");
        if (failed?.status === "rejected") throw failed.reason;
      })()),
  };
}

export function syntheticNpm(codex: string, version: string) {
  return `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path'),args=process.argv.slice(2);
const prefix=args[args.indexOf('--prefix')+1];
if(!prefix || args.at(-1)!==${JSON.stringify(`@openai/codex@${version}`)}) process.exit(96);
const target=path.join(prefix,'node_modules/@openai/codex/vendor/x86_64-unknown-linux-musl/bin/codex');
fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(${JSON.stringify(codex)},target);fs.chmodSync(target,0o700);
`;
}

export function localGit(repository: string) {
  return `#!${process.execPath}
const cp=require('node:child_process'),args=process.argv.slice(2);
// Substitute only the external SCM transport; all Git object/checkout validation stays real.
let actual=args;
if(args.includes('fetch')) { const i=args.indexOf('fetch'); actual=['-c','protocol.file.allow=always',...args.slice(i).map(value=>value==='origin'||/^https:\\/\\/github\\.com\\/reviewrouter-e2e\\/[A-Za-z0-9._-]+$/.test(value)?${JSON.stringify(repository)}:value)]; }
const result=cp.spawnSync('/usr/bin/git',actual,{stdio:'inherit',env:process.env});process.exit(result.status??1);
`;
}

export function preloadSource(input: {
  artifact: string;
  artifactDigest: string;
  origin: string;
  binaries: readonly { from: string; to: string }[];
  oidcPath?: string;
  scopeIndex?: number;
}) {
  return `
const fs=require('node:fs'),crypto=require('node:crypto'),Module=require('node:module');
const artifact=${JSON.stringify(input.artifact)},original=Module.prototype._compile;
if(crypto.createHash('sha256').update(fs.readFileSync(artifact)).digest('hex')!==${JSON.stringify(input.artifactDigest)})throw Error('artifact_changed');
Module.prototype._compile=function(source,filename){if(fs.realpathSync(filename)===fs.realpathSync(artifact)){for(const binary of ${JSON.stringify(input.binaries)}){if(!source.includes(binary.from))throw Error('approved_profile_missing');source=source.replaceAll(binary.from,binary.to);}}return original.call(this,source,filename);};
const networkFetch=globalThis.fetch;
function pairedTarget(url){
 if(url.origin==='https://multi-paired.reviewrouter.invalid')return ${JSON.stringify(input.origin)}+url.pathname+url.search;
 if(url.hostname==='token.actions.githubusercontent.com'&&url.pathname==='/token')return ${JSON.stringify(input.origin + (input.oidcPath ?? "/__oidc"))};
 if(url.hostname==='api.github.com')return ${JSON.stringify(input.origin + "/__github")}+url.pathname+url.search;
 if(url.hostname==='127.0.0.1')return url.href;
 throw Error('paired_external_network_forbidden:'+url.origin);
}
// The Gateway adapter deliberately uses bounded Node HTTP streams instead of
// fetch. Replace only this fixture's external hostname at the socket boundary.
require('node:https').request=(resource,options,callback)=>require('node:http').request(pairedTarget(new URL(resource)),${input.scopeIndex === undefined ? "options" : `{...options,headers:{...options.headers,'x-review-load-index':${JSON.stringify(String(input.scopeIndex))}}}`},callback);
globalThis.fetch=async(resource,init)=>{
 const request=resource instanceof Request?resource:new Request(String(resource),init),url=new URL(request.url);
 const target=pairedTarget(url);
 ${input.scopeIndex === undefined ? "" : `request.headers.set('x-review-load-index',${JSON.stringify(String(input.scopeIndex))});`}
 return networkFetch(target,{method:request.method,headers:request.headers,...(['GET','HEAD'].includes(request.method)?{}:{body:await request.text()}),signal:request.signal});
};
`;
}
