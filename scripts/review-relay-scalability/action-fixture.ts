import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { ReviewAgentProfile } from "../../packages/shared/src/index";
import {
  makeRepository,
  localGit,
  preloadSource,
  syntheticNpm,
} from "../../apps/api/src/test-support/gateway-paired-fixture";
import type { FakeGitHubTransport } from "../review-action-v2-production-e2e/support/fake-github";

const exec = promisify(execFile);
// These are fixture-process memory bounds, not API/relay capacity settings.
// Keep independent Actions bounded without the measured bootstrap GC cost of
// the previous 80 MiB old / 1 MiB semi-space profile with optimize-for-size.
export const actionProcessConfiguration = {
  nodeArguments: ["--max-old-space-size=128", "--max-semi-space-size=4"],
  compileCache: "shared_fixture_cache",
  syntheticAgent: {
    transport: "node_http",
    inheritedActionPreload: false,
    nodeArguments: [
      "--optimize-for-size",
      "--max-old-space-size=32",
      "--max-semi-space-size=1",
    ],
  },
} as const;
export const digest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export const preloadNodeOptions = (preload: string) =>
  `--require=${JSON.stringify(preload)}`;

export async function createActionFixture(
  root: string,
  actionSourceDir: string,
) {
  await writeFile(path.join(root, "package.json"), '{"type":"commonjs"}\n');
  const repository = await makeRepository(root);
  const artifact = path.join(actionSourceDir, "dist/index.js");
  const artifactDigest = digest(await readFile(artifact));
  const profiles = JSON.parse(
    await readFile(
      path.join(
        actionSourceDir,
        "src/control-plane/review-agent-profiles.json",
      ),
      "utf8",
    ),
  ) as ReviewAgentProfile[];
  const approved = profiles.find(
    (profile) => profile.profileRef === "codex-default",
  );
  if (!approved) throw new Error("load_approved_agent_missing");
  const bin = path.join(root, "bin");
  await mkdir(bin);
  const codex = path.join(bin, "synthetic-codex");
  await writeFile(codex, syntheticSevenTurnCodex(approved.packageVersion), {
    mode: 0o700,
  });
  const binaryDigest = digest(await readFile(codex));
  await writeFile(
    path.join(bin, "npm"),
    syntheticNpm(codex, approved.packageVersion),
    { mode: 0o700 },
  );
  await writeFile(path.join(bin, "git"), localGit(repository.directory), {
    mode: 0o700,
  });
  const run = async (input: {
    index: number;
    github: FakeGitHubTransport;
    origin: string;
    audience: string;
    scheduledAt?: number;
    offeredAt?: number;
  }) => {
    const { index, github, origin, audience } = input;
    const offeredAt = input.offeredAt ?? performance.now();
    const scheduledAt = input.scheduledAt ?? offeredAt;
    const work = path.join(root, `runner-${index}`);
    await mkdir(work);
    for (const name of ["home", "temp"]) await mkdir(path.join(work, name));
    const checkout = path.join(work, "repository");
    await exec("/usr/bin/git", [
      "clone",
      "--quiet",
      "--no-hardlinks",
      repository.directory,
      checkout,
    ]);
    await exec("/usr/bin/git", ["-C", checkout, "remote", "remove", "origin"]);
    const preload = path.join(work, "preload.cjs");
    await writeFile(
      preload,
      preloadSource({
        artifact,
        artifactDigest,
        origin,
        binaries: [{ from: approved.binarySha256, to: binaryDigest }],
        oidcPath: `/__oidc/${index}`,
        scopeIndex: index,
      }),
    );
    const fullName = `${github.options.owner}/${github.options.repo}`;
    const event = path.join(work, "event.json");
    await writeFile(
      event,
      JSON.stringify({
        action: "opened",
        number: 42,
        repository: {
          id: Number(github.options.repositoryId),
          name: github.options.repo,
          full_name: fullName,
          owner: { login: github.options.owner },
        },
        pull_request: {
          number: 42,
          head: { sha: repository.headSha, repo: { full_name: fullName } },
          base: { sha: repository.baseSha, repo: { full_name: fullName } },
        },
      }),
    );
    const launchedAt = performance.now();
    try {
      await exec(
        process.execPath,
        [...actionProcessConfiguration.nodeArguments, artifact],
        {
          cwd: checkout,
          timeout: 240_000,
          maxBuffer: 1024 * 1024,
          env: {
            NODE_ENV: "test",
            PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
            HOME: path.join(work, "home"),
            NODE_OPTIONS: preloadNodeOptions(preload),
            NODE_COMPILE_CACHE: path.resolve(
              "tmp/review-relay-scalability/action-compile-cache",
            ),
            CI: "true",
            GITHUB_ACTIONS: "true",
            GITHUB_EVENT_NAME: "pull_request",
            GITHUB_EVENT_PATH: event,
            GITHUB_REPOSITORY: fullName,
            GITHUB_WORKSPACE: checkout,
            GITHUB_OUTPUT: path.join(work, "output"),
            RUNNER_TEMP: path.join(work, "temp"),
            TMPDIR: path.join(work, "temp"),
            REVIEWROUTER_ACTION_V2_MODE: "t0",
            REVIEWROUTER_ACTION_VERSION: "a".repeat(40),
            REVIEW_ROUTER_MODE: "account-gateway",
            INPUT_MODE: "account-gateway",
            INPUT_API_URL: "https://multi-paired.reviewrouter.invalid",
            INPUT_CONTROL_PLANE_URL:
              "https://multi-paired.reviewrouter.invalid",
            REVIEWROUTER_API_URL: "https://multi-paired.reviewrouter.invalid",
            REVIEWROUTER_CONTROL_PLANE_URL:
              "https://multi-paired.reviewrouter.invalid",
            REVIEWROUTER_OIDC_AUDIENCE: audience,
            INPUT_OIDC_AUDIENCE: audience,
            INPUT_PROVIDER_INSTANCE_ID: `codex-rotating:${github.options.repositoryId}`,
            INPUT_WORKFLOW_SCHEMA_VERSION: "2",
            ACTIONS_ID_TOKEN_REQUEST_URL:
              "https://token.actions.githubusercontent.com/token",
            ACTIONS_ID_TOKEN_REQUEST_TOKEN: "disposable-request-token",
          },
        },
      );
      return {
        index,
        scheduledAt,
        offeredAt,
        launchedAt,
        endedAt: performance.now(),
        actionExited: true,
        exitCode: 0,
        signal: null,
      };
    } catch (error) {
      const diagnostic = error as { code?: unknown; signal?: unknown };
      return {
        index,
        scheduledAt,
        offeredAt,
        launchedAt,
        endedAt: performance.now(),
        actionExited: false,
        exitCode: typeof diagnostic.code === "number" ? diagnostic.code : null,
        signal:
          typeof diagnostic.signal === "string" ? diagnostic.signal : null,
      };
    }
  };
  return {
    repository,
    artifactDigest,
    approved: { ...approved, binarySha256: binaryDigest },
    run,
  };
}

function syntheticSevenTurnCodex(version: string) {
  return `#!/usr/bin/env -S -u NODE_OPTIONS node ${actionProcessConfiguration.syntheticAgent.nodeArguments.join(" ")}
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),https=require('node:https'),args=process.argv.slice(2);
if(args.includes('--version')){console.log('codex-cli ${version}');process.exit(0);}
function responseTurn(url,body){
 return new Promise((resolve,reject)=>{
  const target=new URL(url),transport=target.protocol==='https:'?https:http;
  const request=transport.request(target,{method:'POST',headers:{'content-type':'application/json',authorization:process.env.REVIEWROUTER_LOCAL_MODEL_TOKEN,'content-length':Buffer.byteLength(body)}},response=>{
   let text='';response.setEncoding('utf8');
   response.on('data',chunk=>{text+=chunk;});
   response.on('error',reject);
   response.on('end',()=>response.statusCode>=200&&response.statusCode<300&&text.includes('response.completed')?resolve():reject(Error('fixture_response_failed')));
  });
  request.on('error',reject);request.end(body);
 });
}
(async()=>{
 const config=fs.readFileSync(path.join(process.env.CODEX_HOME,'config.toml'),'utf8')+'\\n'+args.join('\\n');
 const base=config.match(/base_url\\s*=\\s*"([^"]+)"/)[1];
 const i=args.includes('--model')?args.indexOf('--model'):args.indexOf('-m'),model=args[i+1];
 for(let turn=0;turn<7;turn++){
  await responseTurn(base.replace(/\\/$/,'')+'/responses',JSON.stringify({model,input:'Disposable workload turn '+turn,stream:true}));
 }
 fs.writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify({findings:[],revalidations:[]}));
 console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:77,output_tokens:49}}));
})().catch(()=>{console.error('synthetic_load_agent_failed');process.exitCode=1;});
`;
}
