import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  new URL("../../.github/workflows/ci.yml", import.meta.url),
  "utf8",
);
const sections = workflow.split(
  "      - name: Compiled Action to RR, Gateway and actual Native request-retry E2E\n",
);
if (sections.length !== 2) throw new Error("native_retry_step_missing");
const step = sections[1]?.split(
  "\n      - name: Preserve joined Native request-retry proof",
)[0];
const body = step?.split("        run: |\n")[1];
if (!body) throw new Error("native_retry_shell_missing");
const shell = body
  .split("\n")
  .map((line) => line.slice(10))
  .join("\n");
const environment = shell.indexOf("export REVIEW_ROUTER_ACTION_SOURCE_DIR=");
const databaseStart = shell.indexOf('pg_name="rr-native-retry-');
const migrationStart = shell.indexOf(
  'DATABASE_URL="$REVIEW_ROUTER_TEST_DATABASE_URL" pnpm',
);
if (
  environment < 0 ||
  databaseStart <= environment ||
  migrationStart <= databaseStart
) {
  throw new Error("native_retry_bootstrap_boundary_missing");
}
const bootstrap =
  shell.slice(0, environment) + shell.slice(databaseStart, migrationStart);

// Execute the workflow's own shell, replacing only Docker and waiting.
// The temporary initialization server accepts sockets before final TCP exists.
const commandDouble = String.raw`
rr_fixture_phase=initializing
sleep() {
  printf 'wait\n' >&2
  if [[ "$RR_PG_FIXTURE_FINAL" == 1 ]]; then rr_fixture_phase=final; fi
  return 0
}
docker() {
  case "$1" in
    run) printf 'fixture-container\n' ;;
    inspect) printf '15432\n' ;;
    rm) printf 'cleanup:%s\n' "$3" >&2 ;;
    exec)
      shift
      local rr_fixture_auth=""
      if [[ "$1" == -e ]]; then rr_fixture_auth="$2"; shift 2; fi
      shift
      local rr_fixture_command="$1"
      shift
      local rr_fixture_tcp=0
      case " $* " in *" -h 127.0.0.1 "*) rr_fixture_tcp=1 ;; esac
      if [[ "$rr_fixture_command" == pg_isready ]]; then
        if [[ "$rr_fixture_tcp" == 0 ]]; then
          printf 'probe:socket:%s\n' "$rr_fixture_phase" >&2
          return 0
        fi
        printf 'probe:tcp:%s\n' "$rr_fixture_phase" >&2
        if [[ "$rr_fixture_phase" == final ]]; then return 0; fi
        return 1
      fi
      if [[ "$rr_fixture_command" != psql ]]; then return 64; fi
      if [[ "$rr_fixture_phase" != final || "$rr_fixture_tcp" != 1 || "$rr_fixture_auth" != PGPASSWORD=postgres ]]; then
        printf 'rejected-create:%s:%s\n' "$rr_fixture_phase" "$rr_fixture_tcp" >&2
        return 9
      fi
      local rr_fixture_sql
      for rr_fixture_sql in "$@"; do :; done
      printf 'create:%s\n' "$rr_fixture_sql" >&2
      if [[ "$RR_PG_FIXTURE_SQL_FAILURE" == 1 ]]; then return 23; fi
      ;;
    *) printf 'unexpected docker operation\n' >&2; return 64 ;;
  esac
}
`;

function exercise(finalAfterWait: boolean, createFailure = false) {
  const result = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-c", commandDouble + bootstrap],
    {
      encoding: "utf8",
      timeout: 5000,
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        NODE_ENV: "test",
        GITHUB_RUN_ID: "fixture",
        GITHUB_RUN_ATTEMPT: "1",
        node_version: "v24.21.0",
        RR_PG_FIXTURE_FINAL: finalAfterWait ? "1" : "0",
        RR_PG_FIXTURE_SQL_FAILURE: createFailure ? "1" : "0",
      },
    },
  );
  if (result.error) throw result.error;
  return { status: result.status, events: result.stderr.trim().split("\n") };
}

const databases = [
  "review_router_native_retry_ci",
  "native_non_entry_rr_private_ci",
  "native_non_entry_rr_public_ci",
  "ag_kernel_test_non_entry_rr_retry_private_ci",
  "ag_kernel_test_non_entry_rr_retry_public_ci",
];
const cleanup = "cleanup:rr-native-retry-fixture-1-v24.21.0";

describe("joined Native request-retry PostgreSQL bootstrap", () => {
  it("waits past socket-only initialization and creates databases on final TCP", () => {
    const result = exercise(true);
    expect(result.status, result.events.join("\n")).toBe(0);
    expect(result.events.filter((event) => event.startsWith("probe:"))).toEqual(
      ["probe:tcp:initializing", "probe:tcp:final", "probe:tcp:final"],
    );
    expect(
      result.events.filter((event) => event.startsWith("create:")),
    ).toEqual(
      databases.map((database) => "create:CREATE DATABASE " + database),
    );
    expect(result.events.at(-1)).toBe(cleanup);
    expect(result.events.filter((event) => event === cleanup)).toHaveLength(1);
  });

  it("does not create any database when final TCP never becomes ready", () => {
    const result = exercise(false);
    expect(result.status).toBe(1);
    expect(
      result.events.filter((event) => event.startsWith("probe:tcp:")),
    ).toHaveLength(31);
    expect(
      result.events.some((event) => /^(create|rejected-create):/.test(event)),
    ).toBe(false);
    expect(result.events.at(-1)).toBe(cleanup);
    expect(result.events.filter((event) => event === cleanup)).toHaveLength(1);
  });

  it("preserves SQL failure and cleans up without attempting later databases", () => {
    const result = exercise(true, true);
    expect(result.status).toBe(23);
    expect(
      result.events.filter((event) => event.startsWith("create:")),
    ).toEqual(["create:CREATE DATABASE review_router_native_retry_ci"]);
    expect(result.events.at(-1)).toBe(cleanup);
    expect(result.events.filter((event) => event === cleanup)).toHaveLength(1);
  });
});
