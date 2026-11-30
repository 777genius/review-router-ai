/**
 * Own one disposable Docker GitLab instance. No host directory, socket, host
 * namespace or elevated capability is mounted into the container. Every removal
 * targets a resource created by this invocation and checked by its private label.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { mkdir, statfs } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { command } from "./process.ts";
import { processEnvironment } from "./actual-web-prerequisites.ts";
import { gitLabTestProfile } from "./gitlab-profile.ts";
import { record, secret } from "./gitlab-http.ts";

const bootstrapRuby = [
  'require "json"; require "securerandom"',
  'raise "fixture_version" unless Gitlab::VERSION == "19.6.2" && !Gitlab.ee?',
  'raise "fixture_not_empty" unless Project.count == 0',
  'root = User.find_by_username!("root")',
  'raise "fixture_root" unless root.admin?',
  "value = SecureRandom.alphanumeric(20)",
  'token = root.personal_access_tokens.build(name: "rr-gitlab-bootstrap", scopes: ["api"], expires_at: Date.current + 1)',
  "token.set_token(value); token.save!",
  'puts "RR_GITLAB_BOOTSTRAP=" + JSON.generate({ version: Gitlab::VERSION, token: value })',
].join("; ");

const omnibus = [
  "external_url 'http://localhost:18185'",
  "nginx['listen_port'] = 80",
  "nginx['listen_https'] = false",
  "letsencrypt['enable'] = false",
  "puma['worker_processes'] = 0",
  "sidekiq['concurrency'] = 10",
  "prometheus_monitoring['enable'] = false",
  "gitlab_kas['enable'] = false",
  "gitlab_rails['usage_ping_enabled'] = false",
  "gitlab_rails['usage_ping_generation_enabled'] = false",
  "gitlab_rails['gitlab_email_enabled'] = false",
  "gitlab_rails['gravatar_enabled'] = false",
  "gitlab_rails['env'] = { 'MALLOC_CONF' => 'dirty_decay_ms:1000,muzzy_decay_ms:1000' }",
].join("; ");

export interface GitLabContainerOwner {
  bootstrapCredential(): Promise<string>;
  assertRunning(): Promise<void>;
  close(): Promise<void>;
  observation(): {
    loopbackOnly: boolean;
    internalNetwork: boolean;
    containerRemoved: boolean;
    volumesRemoved: number;
    networkRemoved: boolean;
  };
}

/** Require the ordinary Linux runner's actual Docker capacity before admission. */
export async function startOwnedGitLab(input: {
  readonly root: string;
  readonly privateDirectory: string;
  readonly signal: AbortSignal;
}): Promise<GitLabContainerOwner> {
  const nonce = randomBytes(12).toString("hex");
  const name = "rr-gitlab-oauth-" + nonce;
  const label = "reviewrouter.gitlab-fixture=" + nonce;
  const directory = join(input.privateDirectory, name);
  await mkdir(directory, { mode: 0o700 });
  const dockerConfig = join(directory, "docker-config");
  await mkdir(dockerConfig, { mode: 0o700 });
  const environment: NodeJS.ProcessEnv = {
    ...processEnvironment(input.root),
    DOCKER_CONFIG: dockerConfig,
  };
  assert.equal(environment.DOCKER_HOST, undefined);
  assert.equal(environment.DOCKER_CONTEXT, undefined);
  let sequence = 0;
  let cleanupSignal: AbortSignal | undefined;
  /** Keep each cleanup client and their shared original deadline finite. */
  const run = (args: readonly string[], timeout = 30_000, cleanup = false) =>
    command(
      "docker",
      args,
      input.root,
      join(directory, String(sequence++) + ".log"),
      environment,
      cleanup && args[0] !== "stop" ? Math.min(timeout, 5_000) : timeout,
      cleanup ? cleanupSignal : input.signal,
    );
  const json = async (
    args: readonly string[],
    cleanup = false,
  ): Promise<unknown> => JSON.parse(await run(args, 30_000, cleanup));
  const labelsMatch = (value: unknown): boolean =>
    record(value)["reviewrouter.gitlab-fixture"] === nonce;
  const single = (value: unknown): Record<string, unknown> => {
    assert.ok(
      Array.isArray(value) && value.length === 1,
      "gitlab_fixture_inspection_shape",
    );
    return record(value[0]);
  };
  const version = record(
    await json(["version", "--format", "{{json .Server}}"]),
  );
  assert.ok(
    typeof version.Version === "string" &&
      Number(version.Version.split(".")[0]) >= 28,
    "gitlab_fixture_requires_localhost_isolation_fix",
  );
  assert.equal(version.Os, "linux");
  assert.equal(version.Arch, "amd64");
  const info = record(await json(["info", "--format", "{{json .}}"]));
  assert.ok(
    typeof info.MemTotal === "number" &&
      info.MemTotal >= gitLabTestProfile.minimumHostMemoryBytes,
    "gitlab_fixture_host_memory",
  );
  assert.ok(
    typeof info.NCPU === "number" && info.NCPU >= 4,
    "gitlab_fixture_host_cpu",
  );
  assert.ok(
    typeof info.DockerRootDir === "string" &&
      info.DockerRootDir.startsWith("/"),
    "gitlab_fixture_local_docker_storage",
  );
  const storage = await statfs(info.DockerRootDir, { bigint: true });
  assert.ok(
    storage.bavail * storage.bsize >=
      BigInt(gitLabTestProfile.minimumFreeStorageBytes),
    "gitlab_fixture_free_storage",
  );
  const addresses = await lookup("localhost", { all: true });
  assert.ok(
    addresses.length > 0 &&
      addresses.every(
        (entry) => entry.address === "127.0.0.1" || entry.address === "::1",
      ),
    "gitlab_fixture_localhost_dns",
  );
  await run(
    ["pull", "--platform", gitLabTestProfile.platform, gitLabTestProfile.image],
    300_000,
  );
  const image = single(
    await json(["image", "inspect", gitLabTestProfile.image]),
  );
  assert.equal(image.Os, "linux");
  assert.equal(image.Architecture, "amd64");
  assert.ok(
    Array.isArray(image.RepoDigests) &&
      image.RepoDigests.some(
        (value) =>
          value === "gitlab/gitlab-ce@" + gitLabTestProfile.manifestDigest ||
          value === gitLabTestProfile.image,
      ),
    "gitlab_fixture_image_digest",
  );
  const plannedVolumes = ["config", "data", "logs"].map(
    (suffix) => name + "-" + suffix,
  );
  const volumes: string[] = [];
  let network: string | undefined;
  let container: string | undefined;
  let closed = false;
  let closing: Promise<void> | undefined;
  let bootstrapped = false;
  const observed = {
    loopbackOnly: false,
    internalNetwork: false,
    containerRemoved: false,
    volumesRemoved: 0,
    networkRemoved: false,
  };
  const assertContainer = async (
    cleanup = false,
  ): Promise<Record<string, unknown>> => {
    assert.ok(container !== undefined, "gitlab_fixture_container_missing");
    const value = single(
      await json(["container", "inspect", container], cleanup),
    );
    assert.equal(value.Id, container);
    assert.ok(
      labelsMatch(record(value.Config).Labels),
      "gitlab_fixture_container_owner",
    );
    return value;
  };
  const owner: GitLabContainerOwner = {
    async bootstrapCredential() {
      assert.ok(!bootstrapped, "gitlab_fixture_bootstrap_once");
      bootstrapped = true;
      await owner.assertRunning();
      assert.ok(container !== undefined);
      const output = await run(
        ["exec", container, "gitlab-rails", "runner", bootstrapRuby],
        180_000,
      );
      const lines = output
        .split(/\r?\n/u)
        .filter((line) => line.startsWith("RR_GITLAB_BOOTSTRAP="));
      assert.equal(lines.length, 1, "gitlab_fixture_bootstrap_result");
      const line = lines[0];
      assert.ok(line !== undefined);
      const value = record(
        JSON.parse(line.slice("RR_GITLAB_BOOTSTRAP=".length)),
      );
      assert.equal(value.version, gitLabTestProfile.version);
      return secret(value.token);
    },
    async assertRunning() {
      input.signal.throwIfAborted();
      assert.ok(!closed);
      const value = await assertContainer();
      const state = record(value.State);
      assert.equal(state.Running, true, "gitlab_fixture_container_stopped");
      assert.equal(state.OOMKilled, false, "gitlab_fixture_container_oom");
    },
    close() {
      return (closing ??= (async () => {
        closed = true;
        cleanupSignal = AbortSignal.timeout(180_000);
        const failures: unknown[] = [];
        const attempt = async (work: () => Promise<void>): Promise<void> => {
          try {
            await work();
          } catch (error) {
            failures.push(error);
          }
        };
        // A Docker create can finish before its client is interrupted. Recover only
        // exact private-labelled resources before deleting anything in this path.
        await attempt(async () => {
          const ids = (
            await run(
              ["ps", "-aq", "--no-trunc", "--filter", "label=" + label],
              30_000,
              true,
            )
          )
            .trim()
            .split(/\r?\n/u)
            .filter(Boolean);
          assert.ok(ids.length <= 1);
          if (ids[0] !== undefined) {
            const value = single(
              await json(["container", "inspect", ids[0]], true),
            );
            assert.equal(value.Name, "/" + name);
            assert.ok(labelsMatch(record(value.Config).Labels));
            assert.match(ids[0], /^[a-f0-9]{64}$/u);
            container = ids[0];
          }
          const names = (
            await run(
              ["volume", "ls", "-q", "--filter", "label=" + label],
              30_000,
              true,
            )
          )
            .trim()
            .split(/\r?\n/u)
            .filter(Boolean);
          assert.ok(names.every((value) => plannedVolumes.includes(value)));
          volumes.splice(0, volumes.length, ...names);
          const networks = (
            await run(
              [
                "network",
                "ls",
                "-q",
                "--no-trunc",
                "--filter",
                "label=" + label,
              ],
              30_000,
              true,
            )
          )
            .trim()
            .split(/\r?\n/u)
            .filter(Boolean);
          assert.ok(networks.length <= 1);
          if (networks[0] !== undefined) {
            const value = single(
              await json(["network", "inspect", networks[0]], true),
            );
            assert.equal(value.Name, name);
            assert.ok(labelsMatch(value.Labels));
            network = networks[0];
          }
        });
        if (container !== undefined) {
          const id = container;
          await attempt(async () => {
            const before = await assertContainer(true);
            const wasRunning = record(before.State).Running === true;
            if (wasRunning)
              await run(["stop", "--time", "30", id], 45_000, true);
            const stopped = record((await assertContainer(true)).State);
            assert.equal(stopped.Running, false);
            assert.equal(stopped.OOMKilled, false);
            assert.ok(
              stopped.ExitCode === 0 ||
                (wasRunning && stopped.ExitCode === 143),
              "gitlab_fixture_unclean_shutdown",
            );
          });
          await attempt(async () => {
            await assertContainer(true);
            await run(["rm", "--force", "--volumes", id], 30_000, true);
            const remaining = await run(
              ["ps", "-aq", "--filter", "id=" + id],
              30_000,
              true,
            );
            assert.equal(remaining.trim(), "");
            observed.containerRemoved = true;
          });
        }
        for (const volume of [...volumes].reverse())
          await attempt(async () => {
            const value = single(
              await json(["volume", "inspect", volume], true),
            );
            assert.equal(value.Name, volume);
            assert.ok(labelsMatch(value.Labels));
            await run(["volume", "rm", volume], 30_000, true);
            const remaining = await run(
              ["volume", "ls", "-q", "--filter", "name=^" + volume + "$"],
              30_000,
              true,
            );
            assert.equal(remaining.trim(), "");
            observed.volumesRemoved++;
          });
        if (network !== undefined)
          await attempt(async () => {
            assert.ok(network !== undefined);
            const value = single(
              await json(["network", "inspect", network], true),
            );
            assert.ok(labelsMatch(value.Labels));
            await run(["network", "rm", network], 30_000, true);
            const remaining = await run(
              ["network", "ls", "-q", "--filter", "id=" + network],
              30_000,
              true,
            );
            assert.equal(remaining.trim(), "");
            observed.networkRemoved = true;
          });
        if (failures.length)
          throw new AggregateError(failures, "gitlab_fixture_cleanup_failed");
      })());
    },
    observation: () => ({ ...observed }),
  };
  try {
    network = (
      await run([
        "network",
        "create",
        "--driver",
        "bridge",
        "--internal",
        "--label",
        label,
        "--opt",
        "com.docker.network.bridge.host_binding_ipv4=127.0.0.1",
        name,
      ])
    ).trim();
    assert.match(network, /^[a-f0-9]{64}$/u);
    const inspectedNetwork = single(
      await json(["network", "inspect", network]),
    );
    assert.equal(inspectedNetwork.Internal, true);
    assert.ok(labelsMatch(inspectedNetwork.Labels));
    observed.internalNetwork = true;
    for (const volume of plannedVolumes) {
      assert.equal(
        (await run(["volume", "create", "--label", label, volume])).trim(),
        volume,
      );
      volumes.push(volume);
    }
    const [config, data, logs] = volumes;
    assert.ok(config !== undefined && data !== undefined && logs !== undefined);
    container = (
      await run([
        "create",
        "--pull=never",
        "--restart=no",
        "--name",
        name,
        "--hostname",
        "gitlab-test",
        "--label",
        label,
        "--network",
        network,
        "--publish",
        "127.0.0.1:18185:80",
        "--publish",
        "[::1]:18185:80",
        "--memory",
        String(gitLabTestProfile.memoryBytes),
        "--memory-swap",
        String(gitLabTestProfile.memoryBytes),
        "--cpus",
        String(gitLabTestProfile.cpus),
        "--pids-limit",
        String(gitLabTestProfile.pids),
        "--shm-size",
        String(gitLabTestProfile.sharedMemoryBytes),
        "--security-opt",
        "no-new-privileges:true",
        "--cap-drop",
        "NET_RAW",
        "--log-driver",
        "local",
        "--log-opt",
        "max-size=10m",
        "--log-opt",
        "max-file=2",
        "--mount",
        "type=volume,source=" + config + ",target=/etc/gitlab",
        "--mount",
        "type=volume,source=" + data + ",target=/var/opt/gitlab",
        "--mount",
        "type=volume,source=" + logs + ",target=/var/log/gitlab",
        "--env",
        "GITLAB_OMNIBUS_CONFIG=" + omnibus,
        gitLabTestProfile.image,
      ])
    ).trim();
    assert.match(container, /^[a-f0-9]{64}$/u);
    await run(["start", container]);
    const value = await assertContainer();
    const host = record(value.HostConfig);
    assert.equal(host.Privileged, false);
    assert.equal(host.NetworkMode, network);
    assert.equal(host.Memory, gitLabTestProfile.memoryBytes);
    assert.equal(host.MemorySwap, gitLabTestProfile.memoryBytes);
    assert.equal(host.NanoCpus, gitLabTestProfile.cpus * 1_000_000_000);
    assert.equal(host.PidsLimit, gitLabTestProfile.pids);
    assert.equal(host.ShmSize, gitLabTestProfile.sharedMemoryBytes);
    assert.ok(
      host.Binds === null ||
        (Array.isArray(host.Binds) && host.Binds.length === 0),
    );
    assert.equal(record(value.NetworkSettings).Networks !== undefined, true);
    assert.equal(
      Object.keys(record(record(value.NetworkSettings).Networks)).length,
      1,
    );
    const ports = record(host.PortBindings);
    assert.deepEqual(ports["80/tcp"], [
      { HostIp: "127.0.0.1", HostPort: "18185" },
      { HostIp: "::1", HostPort: "18185" },
    ]);
    assert.deepEqual(Object.keys(ports), ["80/tcp"]);
    assert.ok(
      Array.isArray(value.Mounts) &&
        value.Mounts.length === 3 &&
        value.Mounts.every((mount) => record(mount).Type === "volume"),
    );
    observed.loopbackOnly = true;
    const deadline = performance.now() + gitLabTestProfile.startupMilliseconds;
    while (true) {
      await owner.assertRunning();
      try {
        const response = await fetch(
          gitLabTestProfile.providerInstance + "/-/readiness?all=1",
          {
            redirect: "error",
            signal: AbortSignal.any([input.signal, AbortSignal.timeout(2_000)]),
          },
        );
        await response.body?.cancel();
        input.signal.throwIfAborted();
        assert.ok(
          performance.now() < deadline,
          "gitlab_fixture_readiness_timeout",
        );
        if (response.ok) break;
      } catch {
        input.signal.throwIfAborted();
      }
      assert.ok(
        performance.now() < deadline,
        "gitlab_fixture_readiness_timeout",
      );
      await delay(
        Math.min(1_000, Math.max(0, deadline - performance.now())),
        undefined,
        { signal: input.signal },
      );
    }
    return owner;
  } catch (error) {
    const primary = new Error("gitlab_fixture_start_failed", { cause: error });
    try {
      await owner.close();
    } catch (cleanup) {
      throw new AggregateError(
        [primary, cleanup],
        "gitlab_fixture_start_and_cleanup_failed",
        { cause: cleanup },
      );
    }
    throw primary;
  }
}
