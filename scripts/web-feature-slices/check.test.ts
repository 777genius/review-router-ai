import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runWebFeatureSlicesCheck } from "./run.ts";
import type { WebCheckOptions } from "./run.ts";
import type { EnforcementMode } from "./profile.ts";

const web = "apps/web";
const repositoryProfile = JSON.parse(
  readFileSync(
    new URL(
      `../../${web}/architecture/consumer-module-profile.json`,
      import.meta.url,
    ),
    "utf8",
  ),
) as Record<string, unknown>;

/** A target-layout module that passes strict mode: three features, one parent with two sub-features. */
const validTree: Readonly<Record<string, string>> = {
  "app/layout.tsx":
    'import type { ReactNode } from "react";\nimport { AlphaBadge } from "@/features/alpha/ui";\nimport "./globals.css";\nexport default function Layout({ children }: { children: ReactNode }) {\n  return <body><AlphaBadge />{children}</body>;\n}\n',
  "app/page.tsx":
    'import { HomeScreen } from "@/composition/home/home-screen";\nexport default function Page() {\n  return <HomeScreen />;\n}\n',
  "app/api/rename/route.ts":
    'import { renameAlpha } from "@/features/alpha/adapters/actions/alpha-actions";\nexport async function POST(): Promise<Response> {\n  return Response.json(await renameAlpha());\n}\n',
  "app/page.test.tsx":
    'import Page from "./page";\nimport { formatAlpha } from "@/features/alpha/application/format-alpha";\nexport const subjects = [Page, formatAlpha];\n',
  "app/globals.css": "",
  "instrumentation.ts": "export function register(): void {}\n",
  "src/composition/home/home-screen.tsx":
    'import { BetaPanel } from "@/features/beta/ui";\nimport { loadAlpha } from "@/features/alpha/server";\nimport { personalLabel } from "@/features/gateway/public";\nexport async function HomeScreen() {\n  return <BetaPanel name={await loadAlpha()} label={personalLabel()} />;\n}\n',
  "src/platform/database/client.ts":
    'export const database = { query: async (): Promise<string> => "alpha" };\n',
  "src/features/alpha/public.ts":
    'export { formatAlpha } from "./application/format-alpha";\nexport type { AlphaId } from "./domain/alpha-id";\n',
  "src/features/alpha/ui.ts":
    'export { AlphaBadge } from "./interface/components/alpha-badge";\n',
  "src/features/alpha/server.ts":
    'export { loadAlpha } from "./adapters/server/load-alpha";\n',
  "src/features/alpha/domain/alpha-id.ts": "export type AlphaId = string;\n",
  "src/features/alpha/application/format-alpha.ts":
    'import type { AlphaId } from "../domain/alpha-id";\nexport const formatAlpha = (id: AlphaId): string => id.toUpperCase();\n',
  "src/features/alpha/application/format-alpha.test.ts":
    'import { formatAlpha } from "./format-alpha";\nimport { betaFixture } from "@/features/beta/beta.test-support";\nexport const cases = [formatAlpha(betaFixture)];\n',
  "src/features/alpha/adapters/server/load-alpha.ts":
    'import { database } from "@/platform/database/client";\nexport const loadAlpha = async (): Promise<string> => database.query();\n',
  "src/features/alpha/adapters/actions/alpha-actions.ts":
    '"use server";\nimport { database } from "@/platform/database/client";\nexport async function renameAlpha(): Promise<string> {\n  return database.query();\n}\n',
  "src/features/alpha/interface/components/alpha-badge.tsx":
    '"use client";\nimport { formatAlpha } from "../../application/format-alpha";\nimport { renameAlpha } from "../../adapters/actions/alpha-actions";\nexport function AlphaBadge() {\n  return <button onClick={() => void renameAlpha()}>{formatAlpha("a")}</button>;\n}\n',
  "src/features/beta/ui.ts":
    'export { BetaPanel } from "./interface/components/beta-panel";\n',
  "src/features/beta/beta.test-support.ts":
    'export const betaFixture = "beta";\n',
  "src/features/beta/domain/beta.ts":
    'import type { AlphaId } from "@/features/alpha/public";\nexport type Beta = { readonly alpha: AlphaId };\n',
  "src/features/beta/application/beta-model.ts":
    'import { formatAlpha } from "@/features/alpha/public";\nimport type { Beta } from "../domain/beta";\nexport const betaTitle = (beta: Beta): string => formatAlpha(beta.alpha);\n',
  "src/features/beta/adapters/inbound-http/beta-handler.ts":
    'import { loadAlpha } from "@/features/alpha/server";\nexport const handleBeta = async (): Promise<Response> => Response.json(await loadAlpha());\n',
  "src/features/beta/interface/components/beta-panel.tsx":
    '"use client";\nimport { AlphaBadge } from "@/features/alpha/ui";\nimport { formatAlpha } from "@/features/alpha/public";\nimport { renameAlpha } from "@/features/alpha/adapters/actions/alpha-actions";\nexport function BetaPanel(props: { name: string; label: string }) {\n  return <form action={renameAlpha}><AlphaBadge />{formatAlpha(props.name)}{props.label}</form>;\n}\n',
  "src/features/gateway/public.ts":
    'export type { GatewayName } from "./domain/gateway-name";\nexport { personalLabel } from "./features/personal/public";\n',
  "src/features/gateway/domain/gateway-name.ts":
    'export type GatewayName = "gateway";\n',
  "src/features/gateway/features/personal/public.ts":
    'export { personalLabel } from "./application/personal-label";\n',
  "src/features/gateway/features/personal/application/personal-label.ts":
    'import type { GatewayName } from "../../../public";\nexport const personalLabel = (): GatewayName => "gateway";\n',
  "src/features/gateway/features/limits/interface/components/limits-line.tsx":
    'import { personalLabel } from "../../../personal/public";\nexport function LimitsLine() {\n  return <span>{personalLabel()}</span>;\n}\n',
};

const useEdges = [
  { from: "beta", to: "alpha" },
  { from: "gateway/personal", to: "gateway" },
  { from: "gateway/limits", to: "gateway/personal" },
];

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function put(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** Feature-map owner of a module-relative path, as the phase 1 codemod writes it. */
function ownerOf(path: string): { feature: string | null; sub: string | null } {
  const feature = /^src\/features\/([^/]+)\/(?:features\/([^/]+)\/)?/u.exec(
    path,
  );
  if (feature) return { feature: feature[1] ?? null, sub: feature[2] ?? null };
  const platform = /^src\/platform\/([^/]+)\//u.exec(path);
  return { feature: platform ? `platform:${platform[1]}` : null, sub: null };
}

type Fixture = Readonly<{
  files?: Readonly<Record<string, string | null>>;
  unmapped?: readonly string[];
  extraEntries?: Readonly<Record<string, unknown>>;
  profile?: Readonly<Record<string, unknown>>;
  snapshot?: readonly string[];
}>;

function fixture(options: Fixture = {}): string {
  const root = mkdtempSync(join(tmpdir(), "web-feature-slices-"));
  roots.push(root);
  const files = Object.entries({ ...validTree, ...options.files }).filter(
    (entry): entry is [string, string] => entry[1] !== null,
  );
  for (const [path, content] of files) put(root, `${web}/${path}`, content);
  const entries: Record<string, unknown> = {};
  for (const [path] of files)
    if (!/\.test(?:-|\.)/u.test(path) && !options.unmapped?.includes(path))
      entries[path] = { ...ownerOf(path), kind: "module", target: path };
  const map = {
    schema: "reviewrouter.web-feature-map.v1",
    features: [
      { name: "alpha", order: 0 },
      { name: "beta", order: 1 },
      { name: "gateway", order: 2 },
    ],
    platform: ["database"],
    subFeatures: { gateway: ["personal", "limits"] },
    entries: { ...entries, ...options.extraEntries },
  };
  put(root, `${web}/architecture/feature-map.json`, JSON.stringify(map));
  put(
    root,
    `${web}/architecture/use-server-exports.json`,
    JSON.stringify({
      schema: "reviewrouter.web-use-server-exports.v1",
      exports: options.snapshot ?? ["renameAlpha"],
    }),
  );
  const profile = {
    ...repositoryProfile,
    features: ["alpha", "beta", "gateway"],
    subFeatures: { gateway: ["personal", "limits"] },
    platform: ["database"],
    useEdges,
    republications: [
      { from: "gateway", to: "gateway/personal", surface: "public" },
    ],
    ...options.profile,
  };
  put(
    root,
    `${web}/architecture/consumer-module-profile.json`,
    JSON.stringify(profile),
  );
  return root;
}

function run(
  root: string,
  mode: EnforcementMode,
  extra: Partial<WebCheckOptions> = {},
) {
  return runWebFeatureSlicesCheck({ repoRoot: root, mode, ...extra });
}

const rulesOf = (report: ReturnType<typeof run>): string[] =>
  [
    ...new Set(
      [...report.invariants, ...report.boundaries].map((item) => item.rule),
    ),
  ].sort();

describe("web feature-slice checker", () => {
  it("enforces strict boundaries by default without a baseline", () => {
    const valid = runWebFeatureSlicesCheck({ repoRoot: fixture() });
    expect(valid.mode).toBe("strict");
    expect(valid.ok).toBe(true);

    const invalid = runWebFeatureSlicesCheck({
      repoRoot: fixture({
        files: {
          "src/features/beta/application/bad.ts":
            'import { AlphaBadge } from "@/features/alpha/ui";\nexport const bad = AlphaBadge;\n',
        },
      }),
    });
    expect(invalid.mode).toBe("strict");
    expect(invalid.ok).toBe(false);
    expect(invalid.boundaries.map((item) => item.rule)).toContain(
      "fms/layer-direction",
    );
  });

  it("accepts the target layout, the recorded deviation and sub-feature edges in strict mode", () => {
    const report = run(fixture(), "strict");
    expect(report.failures).toEqual([]);
    expect(report.boundaries).toEqual([]);
  });

  it.each([
    [
      "application -> other ui.ts",
      {
        "src/features/beta/application/bad.ts":
          'import { AlphaBadge } from "@/features/alpha/ui";\nexport const bad = AlphaBadge;\n',
      },
      ["fms/layer-direction"],
    ],
    [
      "outbound-http -> other server.ts",
      {
        "src/features/beta/adapters/outbound-http/bad.ts":
          'import { loadAlpha } from "@/features/alpha/server";\nexport const bad = loadAlpha;\n',
      },
      ["fms/layer-direction"],
    ],
    [
      "domain -> other public.ts at runtime",
      {
        "src/features/beta/domain/bad.ts":
          'import { formatAlpha } from "@/features/alpha/public";\nexport const bad = formatAlpha;\n',
      },
      ["fms/layer-direction"],
    ],
    [
      "client interface -> other server.ts",
      {
        "src/features/beta/interface/components/bad.tsx":
          '"use client";\nimport { loadAlpha } from "@/features/alpha/server";\nexport const bad = loadAlpha;\n',
      },
      ["client-closure", "fms/layer-direction"],
    ],
    [
      "type-only use of an allowed surface over an undeclared edge",
      {
        "src/features/beta/public.ts":
          'export type { Beta } from "./domain/beta";\n',
        "src/features/alpha/domain/bad.ts":
          'import type { Beta } from "@/features/beta/public";\nexport type Bad = Beta;\n',
      },
      ["fms/feature-cycle", "fms/layer-direction", "fms/use-undeclared"],
    ],
    [
      "deep import into another feature",
      {
        "src/features/beta/interface/components/bad.tsx":
          'import { formatAlpha } from "@/features/alpha/application/format-alpha";\nexport const bad = formatAlpha;\n',
      },
      ["fms/deep-import", "fms/layer-direction"],
    ],
    [
      "lateral sub-feature cycle",
      {
        "src/features/gateway/features/limits/public.ts":
          'export { LimitsLine } from "./interface/components/limits-line";\n',
        "src/features/gateway/features/personal/interface/components/bad.tsx":
          'import { LimitsLine } from "../../../limits/public";\nexport const bad = LimitsLine;\n',
      },
      ["fms/feature-cycle", "fms/layer-direction", "fms/use-undeclared"],
    ],
    [
      "sub-feature outside its parent's subtree",
      {
        "src/features/beta/interface/components/bad.tsx":
          'import { personalLabel } from "@/features/gateway/features/personal/public";\nexport const bad = personalLabel;\n',
      },
      ["fms/not-visible"],
    ],
    [
      "client closure through a plain module",
      {
        "src/features/alpha/application/read-alpha.ts":
          'import { database } from "@/platform/database/client";\nexport const readAlpha = database.query;\n',
        "src/features/alpha/interface/components/bad.tsx":
          '"use client";\nimport { readAlpha } from "../../application/read-alpha";\nexport const bad = readAlpha;\n',
      },
      ["client-closure"],
    ],
    [
      "surface with export * and own code",
      {
        "src/features/alpha/ui.ts":
          'export * from "./interface/components/alpha-badge";\nexport const extra = 1;\n',
      },
      ["surface-content"],
    ],
    [
      "non-Next file in app/",
      { "app/dashboard/helpers.ts": "export const helper = 1;\n" },
      ["app-non-next-file"],
    ],
    [
      "app route -> feature implementation",
      {
        "app/api/bad/route.ts":
          'import { formatAlpha } from "@/features/alpha/application/format-alpha";\nexport async function GET() { return Response.json(formatAlpha("a")); }\n',
      },
      ["app-import-boundary", "fms/deep-import"],
    ],
    [
      "app route -> action helper without a server-action directive",
      {
        "src/features/alpha/adapters/actions/alpha-helper.ts":
          'export async function alphaHelper() { return "a"; }\n',
        "app/api/bad/route.ts":
          'import { alphaHelper } from "@/features/alpha/adapters/actions/alpha-helper";\nexport async function GET() { return Response.json(await alphaHelper()); }\n',
      },
      ["app-import-boundary", "fms/deep-import"],
    ],
    [
      "legacy root and feature imports of app code",
      {
        "src/server/legacy.ts": "export const legacy = 1;\n",
        "src/features/alpha/application/bad.ts":
          'import { legacy } from "@/server/legacy";\nimport Layout from "../../../../app/layout";\nexport const bad = [legacy, Layout];\n',
      },
      ["module-direction", "outside-allowed-root"],
    ],
    [
      "application -> own public.ts",
      {
        "src/features/alpha/application/bad.ts":
          'import { formatAlpha } from "../public";\nexport const bad = formatAlpha;\n',
      },
      ["own-layer"],
    ],
    [
      "adapter outside the adapter kinds",
      {
        "src/features/alpha/adapters/browser/storage.ts":
          "export const storage = 1;\n",
      },
      ["adapters-kind"],
    ],
    [
      "production code imports a test helper",
      {
        "src/features/beta/application/bad.ts":
          'import { betaFixture } from "../beta.test-support";\nexport const bad = betaFixture;\n',
      },
      ["production-imports-test"],
    ],
    [
      "unresolved local import",
      {
        "src/features/alpha/application/bad.ts":
          'import { missing } from "./missing";\nexport const bad = missing;\n',
      },
      ["unresolved-import"],
    ],
  ])("rejects %s", (_name, files, expected) => {
    const report = run(fixture({ files }), "strict");
    expect(report.ok).toBe(false);
    expect(rulesOf(report)).toEqual(expected);
  });

  it("keeps server-action modules in adapters/actions even in transition mode", () => {
    const report = run(
      fixture({
        files: {
          "src/features/alpha/adapters/actions/alpha-actions.ts": null,
          "src/features/alpha/application/alpha-actions.ts":
            '"use server";\nexport async function renameAlpha(): Promise<string> { return "a"; }\n',
          "src/features/alpha/interface/components/alpha-badge.tsx":
            '"use client";\nimport { formatAlpha } from "../../application/format-alpha";\nimport { renameAlpha } from "../../application/alpha-actions";\nexport function AlphaBadge() { return <button onClick={() => void renameAlpha()}>{formatAlpha("a")}</button>; }\n',
          "app/api/rename/route.ts":
            'import { renameAlpha } from "@/features/alpha/application/alpha-actions";\nexport async function POST(): Promise<Response> { return Response.json(await renameAlpha()); }\n',
        },
      }),
      "transition",
    );
    expect(report.ok).toBe(false);
    expect(report.invariants.map((item) => item.rule)).toContain(
      "use-server-location",
    );
  });

  it("keeps ordinary action helpers private to their feature", () => {
    const files = {
      "src/features/alpha/adapters/actions/alpha-helper.ts":
        'export async function alphaHelper(): Promise<string> { return "a"; }\n',
      "src/features/alpha/adapters/actions/alpha-actions.ts":
        '"use server";\nimport { alphaHelper } from "./alpha-helper";\nexport async function renameAlpha(): Promise<string> {\n  return alphaHelper();\n}\n',
    };
    expect(run(fixture({ files }), "strict").ok).toBe(true);

    const report = run(
      fixture({
        files: {
          ...files,
          "src/features/beta/interface/components/bad.tsx":
            'import { alphaHelper } from "@/features/alpha/adapters/actions/alpha-helper";\nexport const bad = alphaHelper;\n',
        },
      }),
      "strict",
    );
    expect(report.ok).toBe(false);
    expect(rulesOf(report)).toContain("fms/deep-import");
  });

  it("checks only invariants in transition mode", () => {
    const boundaryViolation = {
      "src/features/beta/application/bad.ts":
        'import { AlphaBadge } from "@/features/alpha/ui";\nexport const bad = AlphaBadge;\n',
    };
    expect(run(fixture({ files: boundaryViolation }), "transition").ok).toBe(
      true,
    );
    const report = run(
      fixture({
        files: {
          "src/features/alpha/adapters/actions/alpha-actions.ts":
            '"use server";\nexport const limit = 5;\nexport async function renameAlpha(): Promise<string> {\n  return "a";\n}\n',
          "src/features/alpha/interface/components/inline.tsx":
            'export function Inline() {\n  async function act() {\n    "use server";\n  }\n  return <form action={act} />;\n}\n',
          "src/features/alpha/application/unmapped.ts":
            "export const unmapped = 1;\n",
          "src/features/gateway/features/limits/application/misowned.ts":
            "export const misowned = 1;\n",
        },
        unmapped: [
          "src/features/alpha/application/unmapped.ts",
          "src/features/gateway/features/limits/application/misowned.ts",
        ],
        extraEntries: {
          "src/features/alpha/application/gone.ts": {
            feature: "alpha",
            sub: null,
            kind: "module",
            target: "src/features/alpha/application/gone.ts",
          },
          "app/old-layout.tsx": {
            feature: "gateway",
            sub: "personal",
            kind: "module",
            target:
              "src/features/gateway/features/limits/application/misowned.ts",
          },
          "src/features/beta/ui.ts": {
            feature: "beta",
            sub: null,
            kind: "module",
            target: "src/features/alpha/ui.ts",
          },
        },
      }),
      "transition",
    );
    expect(report.boundaries).toEqual([]);
    expect(rulesOf(report)).toEqual([
      "feature-map-coverage",
      "feature-map-duplicate",
      "feature-map-owner",
      "feature-map-stale",
      "inline-server-action",
      "use-server-export",
      "use-server-snapshot",
    ]);
  });

  it("rejects a missing declared target in strict mode even when the source exists", () => {
    const path = "src/features/alpha/application/format-alpha.ts";
    const root = fixture({
      extraEntries: {
        [path]: {
          feature: "alpha",
          sub: null,
          kind: "module",
          target: "src/features/alpha/application/missing.ts",
        },
      },
    });

    expect(run(root, "transition").ok).toBe(true);
    expect(run(root, "ratchet", { writeBaseline: true }).ok).toBe(true);

    const strict = run(root, "strict");
    expect(strict.ok).toBe(false);
    expect(rulesOf(strict)).toEqual(["feature-map-stale"]);
    expect(strict.invariants).toEqual([
      expect.objectContaining({
        rule: "feature-map-stale",
        path: `${web}/${path}`,
      }),
    ]);
  });

  it("rejects a declared edge against the feature-map order", () => {
    const report = run(
      fixture({
        profile: { useEdges: [...useEdges, { from: "alpha", to: "beta" }] },
      }),
      "transition",
    );
    expect(report.invariants.map((item) => item.message)).toEqual([
      "declared use edges form a cycle: alpha -> beta -> alpha",
      "use edge alpha -> beta points up the feature-map order (0 -> 1)",
    ]);
  });

  it("ratchets boundary counts per (rule, source feature, target feature) and only lowers the baseline", () => {
    const first = {
      "src/features/beta/application/bad.ts":
        'import { AlphaBadge } from "@/features/alpha/ui";\nexport const bad = AlphaBadge;\n',
    };
    const root = fixture({ files: first });
    expect(run(root, "ratchet").failures).toEqual([
      "[ratchet] missing apps/web/architecture/web-boundaries.baseline.json; record it with --write-baseline",
    ]);
    expect(run(root, "ratchet", { writeBaseline: true }).ok).toBe(true);
    expect(run(root, "ratchet").ok).toBe(true);

    const worse = "src/features/beta/application/worse.ts";
    put(
      root,
      `${web}/${worse}`,
      'import { AlphaBadge } from "@/features/alpha/ui";\nexport const worse = AlphaBadge;\n',
    );
    const mapPath = join(root, `${web}/architecture/feature-map.json`);
    const map = JSON.parse(readFileSync(mapPath, "utf8")) as {
      entries: Record<string, unknown>;
    };
    map.entries[worse] = {
      feature: "beta",
      sub: null,
      kind: "module",
      target: worse,
    };
    writeFileSync(mapPath, JSON.stringify(map));
    const grown = run(root, "ratchet");
    expect(grown.failures[0]).toBe(
      "[ratchet] above baseline: fms/layer-direction beta -> alpha: 2 (baseline 1)",
    );
    expect(run(root, "ratchet", { writeBaseline: true }).ok).toBe(false);

    for (const path of [worse, "src/features/beta/application/bad.ts"]) {
      rmSync(join(root, `${web}/${path}`));
      delete map.entries[path];
    }
    writeFileSync(mapPath, JSON.stringify(map));
    expect(run(root, "ratchet").failures).toEqual([
      "[ratchet] below baseline, lower apps/web/architecture/web-boundaries.baseline.json with --write-baseline: fms/layer-direction beta -> alpha: 0 (baseline 1)",
    ]);
    expect(run(root, "ratchet", { writeBaseline: true }).ok).toBe(true);
    expect(run(root, "ratchet").ok).toBe(true);
  });
});
