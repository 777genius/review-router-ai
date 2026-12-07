import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, matchesGlob } from "node:path";
import test from "node:test";
import { changedPaths, classifyChangedPaths } from "./ci-impact.mjs";

const cases = [
  ["empty diff fails closed", [], "full"],
  ["docs only", ["README.md", "docs/guide.md"], "docs"],
  ["deployment Markdown only", ["ai-docs/deployments/rollout.md"], "docs"],
  [
    "review history decision index must run full architecture checks",
    ["ai-docs/decisions/README.md"],
    "full",
  ],
  [
    "review history scoped decision must run full architecture checks",
    ["ai-docs/decisions/032-review-history-scoped-composition.md"],
    "full",
  ],
  [
    "review history decision mixed with ordinary documentation is full",
    ["README.md", "ai-docs/decisions/README.md"],
    "full",
  ],
  [
    "evidence JSON is not documentation",
    ["ai-docs/evidence/receipt.json"],
    "full",
  ],
  ["scripts in docs are executable", ["docs/example.sh"], "full"],
  ["repo instructions change is not docs-only", ["AGENTS.md"], "full"],
  ["architecture decisions", ["ai-docs/decisions/030-standard.md"], "full"],
  ["architecture decision index", ["ai-docs/decisions/README.md"], "full"],
  ["operation contracts", ["ai-docs/operations/08-cutover.md"], "full"],
  ["beta runbook", ["ai-docs/BETA_RUNBOOK.md"], "full"],
  ["agent entry runbook", ["ai-docs/AGENT_START_HERE.md"], "full"],
  ["release ADR", ["docs/adr/ADR-private-pg17-release-authority.md"], "full"],
  ["review evidence markdown", ["docs/release-evidence/proof.md"], "full"],
  [
    "private PG17 runbook",
    ["docs/operations/private-pg17-release-rollout.md"],
    "full",
  ],
  ["ordinary operations prose", ["docs/operations/ci-impact-smoke.md"], "docs"],
  [
    "Next Server Component is full",
    ["apps/web/app/dashboard/limits.tsx"],
    "full",
  ],
  ["shared visual component", ["packages/ui/src/button/button.tsx"], "ui"],
  [
    "CSS and images",
    ["apps/web/app/theme.css", "apps/web/public/logo.svg"],
    "ui",
  ],
  [
    "visual plus docs",
    ["docs/guide.md", "packages/ui/src/badge/badge.tsx"],
    "ui",
  ],
  ["API route must be full", ["apps/web/app/api/session/route.tsx"], "full"],
  [
    "server rendering implementation must be full",
    ["apps/web/src/server/index.tsx"],
    "full",
  ],
  ["auth implementation must be full", ["apps/web/app/auth/page.tsx"], "full"],
  [
    "client component in account pages is full",
    [
      "apps/web/src/features/account-gateway/features/limits/interface/components/account-limits-line.tsx",
    ],
    "full",
  ],
  ["backend code must be full", ["apps/api/src/index.ts"], "full"],
  [
    "backend plus visual must be full",
    ["apps/api/src/index.ts", "apps/web/app/page.tsx"],
    "full",
  ],
  ["database change must be full", ["prisma/schema.prisma"], "full"],
  ["workflow change must be full", [".github/workflows/ci.yml"], "full"],
  ["shared toolchain change must be full", ["pnpm-lock.yaml"], "full"],
  [
    "test harness change must be full",
    ["scripts/self-hosted-e2e/run.mjs"],
    "full",
  ],
  ["invalid path must be full", ["docs/../unsafe.md"], "full"],
  ["nonstring must be full", [null], "full"],
];

for (const [label, paths, expected] of cases)
  test(label, () => assert.equal(classifyChangedPaths(paths), expected));

test("complete Git diff includes both sides of a cross-tier rename", () => {
  const cwd = mkdtempSync(join(tmpdir(), "ci-impact-"));
  const git = (...args) =>
    execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
  const commit = (message) => {
    git("add", "-A");
    git(
      "-c",
      "user.name=CI",
      "-c",
      "user.email=ci@example.invalid",
      "commit",
      "-q",
      "-m",
      message,
    );
    return git("rev-parse", "HEAD");
  };
  try {
    git("init", "-q");
    mkdirSync(join(cwd, "docs"));
    writeFileSync(join(cwd, "docs/guide.md"), "Read me\n");
    const base = commit("documentation");
    mkdirSync(join(cwd, "apps/web/src/server"), { recursive: true });
    rmSync(join(cwd, "docs/guide.md"));
    writeFileSync(join(cwd, "apps/web/src/server/route.tsx"), "export {};\n");
    const head = commit("move code");
    const paths = changedPaths(base, head, cwd);
    assert.deepEqual(
      [...paths].sort(),
      ["docs/guide.md", "apps/web/src/server/route.tsx"].sort(),
    );
    assert.equal(classifyChangedPaths(paths), "full");
    assert.equal(changedPaths("not-a-sha", head, cwd), null);
    assert.equal(changedPaths(base, base, cwd), null);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("CI impact selector uses its dedicated runner with hosted fallbacks", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const block = workflow.match(
    /^ {2}impact:\n([\s\S]*?)(?=^ {2}[a-z][\w-]+:\s*$)/m,
  )?.[1];
  assert.ok(block, "CI impact job is missing");
  assert.equal(
    block.match(/^ {4}runs-on: (.+)$/m)?.[1],
    "${{ github.event_name == 'pull_request' && contains(github.event.pull_request.labels.*.name, 'ci:github-hosted') && 'ubuntu-latest' || " +
      "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository && 'ubuntu-latest' || " +
      "vars.CI_IMPACT_RUNNER || 'ubuntu-latest' }}",
  );
  assert.doesNotMatch(block, /vars\.CI_LINUX_[A-Z_]+/u);
  assert.match(block, /git show "\$\{CI_BASE_SHA\}:scripts\/ci-impact\.mjs"/);
  assert.match(workflow, /^ {2}quality-gates:$/m);
});

test("Web PostgreSQL contracts are required by the tier-specific quality gate", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const job = (name) =>
    workflow
      .split("\n  " + name + ":\n")[1]
      ?.split(/\n\x20{2}[a-z][\w-]+:\n/)[0];
  const postgres = job("web-postgres-contracts");
  const gate = job("quality-gates");
  assert.ok(postgres);
  assert.ok(gate);
  assert.equal(
    postgres.match(/^ {4}if: (.+)$/m)?.[1],
    job("quality-db-contracts").match(/^ {4}if: (.+)$/m)?.[1],
  );
  assert.match(gate, /^ {8}web-postgres-contracts,$/m);
  assert.match(
    gate,
    /WEB_POSTGRES_CONTRACTS_RESULT: \$\{\{ needs\.web-postgres-contracts\.result \}\}/,
  );
  assert.match(gate, /results=\([^\n]*"\$WEB_POSTGRES_CONTRACTS_RESULT"\)/);
  assert.match(gate, /labels=\([^\n]*web-postgres-contracts\)/);
  assert.match(
    gate,
    /docs\) expected=\(skipped skipped skipped success skipped skipped\)/,
  );
  assert.match(
    gate,
    /ui\) expected=\(success skipped skipped success skipped skipped\)/,
  );
  assert.match(
    gate,
    /full\) expected=\(success success success success success success\)/,
  );
});

/**
 * GitHub evaluates paths filters in order: matching later ! patterns negate
 * an earlier include. Test the exact trigger declarations, not an independent
 * manually maintained marketing allowlist.
 */
function workflowPaths(yaml, event) {
  const lines = yaml.split("\n");
  const start = lines.indexOf("  " + event + ":");
  assert.ok(start >= 0, "Missing " + event + " trigger");
  const next = lines.findIndex(
    (line, i) => i > start && /^ {2}[a-z][\w-]*:\s*$/.test(line),
  );
  const block = lines.slice(start + 1, next < 0 ? lines.length : next);
  const pathsIndex = block.indexOf("    paths:");
  assert.ok(pathsIndex >= 0, "Missing path filter on " + event);
  const patterns = [];
  for (const line of block.slice(pathsIndex + 1)) {
    if (/^\s*#/.test(line)) continue;
    const match = /^ {6}- (.+)$/.exec(line);
    if (!match) break;
    const literal = match[1].trim();
    patterns.push(literal.replace(/^(['"])(.*)\1$/, "$2"));
  }
  return patterns;
}

function matchingPath(patterns, path) {
  let selected = false;
  for (const token of patterns) {
    const excluded = token.startsWith("!");
    if (matchesGlob(path, excluded ? token.slice(1) : token))
      selected = !excluded;
  }
  return selected;
}

function assertWebRoutingFixtures(paths) {
  for (const path of paths) {
    assert.ok(
      existsSync(new URL("../" + path, import.meta.url)),
      "Web routing fixture is missing: " + path,
    );
  }
}

test("marketing-only E2E filters keep real dashboard and shared contracts", () => {
  const workflows = [
    [
      "skills-browser.yml",
      ["pull_request"],
      "packages/features/review-skills/src/index.ts",
    ],
    [
      "memory-projections.yml",
      ["pull_request", "push"],
      "packages/features/memory/src/index.ts",
    ],
    [
      "unified-ocr-ui.yml",
      ["pull_request"],
      "packages/features/review-run-control/src/index.ts",
    ],
  ];
  const marketing = [
    "apps/web/src/features/marketing/interface/components/home-hero.tsx",
    "apps/web/src/features/marketing/interface/components/home-landing.css",
    "apps/web/app/page.tsx",
    "apps/web/app/pricing/route.ts",
    "apps/web/app/privacy/route.ts",
    "apps/web/app/terms/route.ts",
    "apps/web/app/security/page.tsx",
    "apps/web/app/robots.ts",
    "apps/web/app/sitemap.ts",
  ];
  const shared = [
    "apps/web/app/layout.tsx",
    "apps/web/src/features/site-chrome/interface/components/primary-nav.tsx",
    "apps/web/app/globals.css",
    "apps/web/src/features/review-skills/interface/components/review-skills-section.tsx",
    "apps/web/src/features/review-skills/adapters/server/review-skills-dashboard.ts",
    "apps/web/src/features/review-skills/adapters/actions/review-skills-actions.ts",
  ];
  assertWebRoutingFixtures([...marketing, ...shared]);
  for (const [workflow, events, ownFeature] of workflows) {
    const source = readFileSync(
      new URL("../.github/workflows/" + workflow, import.meta.url),
      "utf8",
    );
    for (const event of events) {
      const patterns = workflowPaths(source, event);
      const include = patterns.indexOf("apps/web/**");
      assert.ok(include >= 0, workflow + ": broad shared-web admission lost");
      const exclusions = patterns.filter((pattern) => pattern.startsWith("!"));
      assert.ok(
        exclusions.length >= 10,
        workflow + ": missing narrow marketing exclusions",
      );
      assert.ok(
        patterns.indexOf(exclusions[0]) > include,
        workflow + ": exclusions must follow inclusion",
      );
      for (const path of marketing) {
        assert.equal(
          matchingPath(patterns, path),
          false,
          workflow + " " + event + " should omit " + path,
        );
      }
      for (const path of [
        ...shared,
        ownFeature,
        ".github/workflows/" + workflow,
      ]) {
        assert.equal(
          matchingPath(patterns, path),
          true,
          workflow + " " + event + " must test " + path,
        );
      }
      assert.equal(
        [
          "apps/web/src/features/marketing/interface/components/home-hero.tsx",
          "apps/web/app/layout.tsx",
        ].some((path) => matchingPath(patterns, path)),
        true,
        workflow + ": mixed marketing and shared change must run",
      );
    }
    assert.match(source, /workflow_dispatch:/);
  }
});

test("PostgreSQL and memory E2E defer Draft but qualify Ready/main", () => {
  const files = [
    ["provider-accounts-c1.yml", "qualify", true, false],
    ["account-gateway-long-run.yml", "qualify", true, false],
    ["account-gateway-operator-grants.yml", "qualify", true, false],
    ["hindsight-memory-qualification.yml", "native", true, true],
    ["memory-quality-evals.yml", "contracts", false, true],
  ];
  for (const [filename, job, hasPush, hasDispatch] of files) {
    const source = readFileSync(
      new URL("../.github/workflows/" + filename, import.meta.url),
      "utf8",
    );
    const [trigger, jobs] = source.split("\njobs:");
    assert.ok(jobs, filename + ": job graph missing");
    assert.match(
      trigger,
      /pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review\]/,
    );
    assert.equal(
      (trigger.match(/^ {4}types:/gm) || []).length,
      1,
      filename + ": duplicate PR event types are invalid YAML",
    );
    assert.equal(
      trigger.includes("  push:"),
      hasPush,
      filename + ": main/feature push changed",
    );
    assert.equal(
      trigger.includes("  workflow_dispatch:"),
      hasDispatch,
      filename + ": manual qualification changed",
    );
    const start = jobs.indexOf("\n  " + job + ":\n");
    assert.ok(start >= 0, filename + ": missing original E2E");
    const afterHeader = jobs.slice(start + job.length + 5);
    const nextJob = afterHeader.search(/\n {2}[a-z][\w-]*:\n/);
    const body = nextJob < 0 ? afterHeader : afterHeader.slice(0, nextJob);
    assert.match(
      body,
      /^ {4}if: github\.event_name != 'pull_request' \|\| github\.event\.pull_request\.draft != true$/m,
      filename + ": Draft must not start native/database E2E",
    );
    assert.doesNotMatch(body, /continue-on-error:\s*true/);
    assert.match(body, / {4}timeout-minutes: /);
  }
  const quality = readFileSync(
    new URL("../.github/workflows/memory-quality-evals.yml", import.meta.url),
    "utf8",
  );
  assert.match(
    quality,
    /live-tuning:[\s\S]*?inputs\.mode == 'live-tuning' && github\.ref == 'refs\/heads\/main'/,
  );
});

test("PR supersession does not cancel exact-main CI and database E2E evidence", () => {
  const names = [
    ["ci.yml", "ci-v2-${{ github.workflow }}"],
    ["account-gateway-long-run.yml", "account-gateway-long-run-p115"],
    [
      "account-gateway-operator-grants.yml",
      "account-gateway-operator-grants-s",
    ],
    ["hindsight-memory-qualification.yml", "hindsight-native"],
    ["memory-projections.yml", "memory-authority"],
    ["provider-accounts-c1.yml", "provider-accounts-c1"],
  ];
  for (const [file, prefix] of names) {
    const source = readFileSync(
      new URL("../.github/workflows/" + file, import.meta.url),
      "utf8",
    );
    const header = source.split("\njobs:")[0];
    assert.match(
      header,
      /^ {2}pull_request:/m,
      file + ": original PR trigger removed",
    );
    assert.match(
      header,
      /^ {2}push:/m,
      file + ": original main/feature push removed",
    );
    const group =
      "  group: " +
      prefix +
      "-${{ github.event_name }}-${{ github.event_name == 'pull_request' && (github.event.pull_request.number || github.ref) || github.run_id }}";
    assert.ok(
      header.includes(group),
      file + ": each push must have unique immutable run identity",
    );
    assert.ok(
      header.includes(
        "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
      ),
      file + ": only obsolete PR runs may be cancelled",
    );
    assert.doesNotMatch(
      header,
      /cancel-in-progress:.*github\.event_name == 'push'/,
    );
  }
});

test("statistics-only routes use dedicated browser E2E, not Skills, Memory or OCR", () => {
  const statisticsFile = readFileSync(
    new URL(
      "../.github/workflows/statistics-followthrough-browser.yml",
      import.meta.url,
    ),
    "utf8",
  );
  const statisticsPaths = workflowPaths(statisticsFile, "pull_request");
  const own = [
    "apps/web/src/features/provider-usage/interface/components/provider-usage-view.tsx",
    "apps/web/src/features/review-statistics/interface/components/review-statistics-section.tsx",
    "apps/web/app/api/dashboard/provider-usage/route.ts",
    "apps/web/src/features/provider-usage/adapters/inbound-http/dashboard-provider-usage-route.ts",
    "apps/web/app/api/dashboard/review-statistics/route.ts",
    "apps/web/src/features/review-statistics/adapters/inbound-http/review-statistics-route.ts",
  ];
  const shared = [
    "apps/web/app/layout.tsx",
    "apps/web/src/features/site-chrome/interface/components/primary-nav.tsx",
    "apps/web/src/composition/dashboard-workspace/dashboard-workspace-page.tsx",
  ];
  assertWebRoutingFixtures([...own, ...shared]);
  for (const path of own) {
    assert.equal(
      matchingPath(statisticsPaths, path),
      true,
      "Dedicated Statistics browser must own: " + path,
    );
  }
  for (const [file, events] of [
    ["skills-browser.yml", ["pull_request"]],
    ["memory-projections.yml", ["pull_request", "push"]],
    ["unified-ocr-ui.yml", ["pull_request"]],
  ]) {
    const src = readFileSync(
      new URL("../.github/workflows/" + file, import.meta.url),
      "utf8",
    );
    for (const event of events) {
      const patterns = workflowPaths(src, event);
      assert.ok(
        patterns.includes("apps/web/**"),
        file + ": retain broad shared-web admission",
      );
      for (const path of own)
        assert.equal(
          matchingPath(patterns, path),
          false,
          file + " " + event + ": wrong Statistics owner",
        );
      for (const path of shared)
        assert.equal(
          matchingPath(patterns, path),
          true,
          file + " " + event + ": shared path must run",
        );
      const mixed = [own[0], shared[0]];
      assert.equal(
        mixed.some((path) => matchingPath(patterns, path)),
        true,
        file + " " + event + ": mixed change must run native browser suite",
      );
    }
    assert.match(
      src,
      /workflow_dispatch:/,
      file + ": manual qualification retained",
    );
  }
});
