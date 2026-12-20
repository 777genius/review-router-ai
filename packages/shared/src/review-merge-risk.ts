/**
 * Deterministic merge-risk assessment for a reviewed change.
 *
 * Pure policy: the same facts always produce the same score, without a model
 * call. Score 5 is the safest result and 1 the riskiest, matching the
 * "Review score 3/5 · Moderate merge risk" presentation. Publishers render it;
 * a future approval policy consumes it through {@link MergeRiskDecisionPolicy}.
 */

export const mergeRiskPolicyVersion = "merge-risk.v1";

export type MergeRiskScore = 1 | 2 | 3 | 4 | 5;

export type MergeRiskLevel =
  | "very_high"
  | "high"
  | "moderate"
  | "low"
  | "minimal";

export type SensitiveChangeArea =
  | "auth"
  | "migrations"
  | "payments"
  | "secrets"
  | "ci"
  | "lockfile";

export type MergeRiskFindingCounts = {
  readonly critical: number;
  readonly major: number;
  readonly minor: number;
  readonly info: number;
};

/** Measured change facts. Omit the whole value when the diff is unknown. */
export type MergeRiskChangeFacts = {
  readonly changedFiles: number;
  /** Added plus deleted lines that were actually measured. */
  readonly changedLines: number;
  /** Some file diffs were not measurable (collapsed, too large, truncated). */
  readonly partial?: boolean | undefined;
  readonly paths: readonly string[];
};

/** Re-verification of findings reported by the previous review. */
export type MergeRiskPriorFindings = {
  readonly fixesVerified: number;
  readonly unverified: number;
  readonly confirmedOpen: number;
};

export type MergeRiskInput = {
  readonly findings: MergeRiskFindingCounts;
  readonly reviewState?: "complete" | "incomplete" | undefined;
  readonly change?: MergeRiskChangeFacts | undefined;
  readonly priorFindings?: MergeRiskPriorFindings | undefined;
};

export type MergeRiskReason =
  | { readonly code: "critical_findings"; readonly count: number }
  | { readonly code: "major_findings"; readonly count: number }
  | { readonly code: "minor_findings"; readonly count: number }
  | { readonly code: "review_incomplete" }
  | {
      readonly code: "large_change";
      readonly size: "large" | "sizable";
      readonly changedLines: number;
      readonly changedFiles: number;
      readonly partial: boolean;
    }
  | {
      readonly code: "sensitive_paths";
      readonly areas: readonly SensitiveChangeArea[];
    }
  | { readonly code: "prior_findings_open"; readonly count: number }
  | { readonly code: "prior_findings_unverified"; readonly count: number }
  | { readonly code: "prior_fixes_verified"; readonly count: number }
  | { readonly code: "no_blocking_findings" }
  | { readonly code: "small_change"; readonly changedLines: number };

export type MergeRiskAssessment = {
  readonly policyVersion: typeof mergeRiskPolicyVersion;
  readonly score: MergeRiskScore;
  readonly level: MergeRiskLevel;
  /** One to three reasons, most significant first. */
  readonly reasons: readonly MergeRiskReason[];
};

/**
 * Seam for the follow-up auto-approval work. Nothing implements it yet, and the
 * score alone never authorizes an approval: an implementation must also check
 * the repository policy and the actual merge gate.
 */
export type MergeRiskDecision =
  | { readonly kind: "approve" }
  | { readonly kind: "no_action"; readonly reason: string };

export interface MergeRiskDecisionPolicy {
  decide(assessment: MergeRiskAssessment): MergeRiskDecision;
}

const levelByScore: Readonly<Record<MergeRiskScore, MergeRiskLevel>> = {
  1: "very_high",
  2: "high",
  3: "moderate",
  4: "low",
  5: "minimal",
};

const labelByLevel: Readonly<Record<MergeRiskLevel, string>> = {
  very_high: "Very high merge risk",
  high: "High merge risk",
  moderate: "Moderate merge risk",
  low: "Low merge risk",
  minimal: "Minimal merge risk",
};

const shortLabelByLevel: Readonly<Record<MergeRiskLevel, string>> = {
  very_high: "Very high risk",
  high: "High risk",
  moderate: "Moderate risk",
  low: "Low risk",
  minimal: "Minimal risk",
};

const areaLabels: Readonly<Record<SensitiveChangeArea, string>> = {
  auth: "authentication",
  migrations: "database migrations",
  payments: "payments",
  secrets: "secrets",
  ci: "CI configuration",
  lockfile: "dependency lockfiles",
};

/** High-impact areas weigh more than build plumbing. */
const areaWeights: Readonly<Record<SensitiveChangeArea, number>> = {
  auth: 2,
  migrations: 2,
  payments: 2,
  secrets: 2,
  ci: 1,
  lockfile: 1,
};
const areaOrder: readonly SensitiveChangeArea[] = [
  "secrets",
  "auth",
  "payments",
  "migrations",
  "ci",
  "lockfile",
];

const largeChangeLines = 1_000;
const mediumChangeLines = 300;
const mediumChangeFiles = 25;
const smallChangeLines = 50;
const maxSensitivePoints = 3;

export function mergeRiskLevel(score: MergeRiskScore): MergeRiskLevel {
  return levelByScore[score];
}

export function mergeRiskLabel(score: MergeRiskScore): string {
  return labelByLevel[levelByScore[score]];
}

export function mergeRiskShortLabel(score: MergeRiskScore): string {
  return shortLabelByLevel[levelByScore[score]];
}

export function isMergeRiskScore(value: unknown): value is MergeRiskScore {
  return (
    value === 1 || value === 2 || value === 3 || value === 4 || value === 5
  );
}

export function assessMergeRisk(input: MergeRiskInput): MergeRiskAssessment {
  const { findings, change, priorFindings } = input;
  assertCounts([
    findings.critical,
    findings.major,
    findings.minor,
    findings.info,
  ]);
  if (change) assertCounts([change.changedFiles, change.changedLines]);
  if (priorFindings)
    assertCounts([
      priorFindings.fixesVerified,
      priorFindings.unverified,
      priorFindings.confirmedOpen,
    ]);

  const factors: {
    readonly points: number;
    readonly reason: MergeRiskReason;
  }[] = [];
  const add = (points: number, reason: MergeRiskReason) => {
    if (points > 0) factors.push({ points, reason });
  };
  add(findings.critical * 8, {
    code: "critical_findings",
    count: findings.critical,
  });
  add(Math.min(findings.major * 3, 6), {
    code: "major_findings",
    count: findings.major,
  });
  add(Math.min(findings.minor, 2), {
    code: "minor_findings",
    count: findings.minor,
  });
  const incomplete = input.reviewState === "incomplete";
  add(incomplete ? 2 : 0, { code: "review_incomplete" });
  if (priorFindings) {
    add(priorFindings.confirmedOpen > 0 ? 2 : 0, {
      code: "prior_findings_open",
      count: priorFindings.confirmedOpen,
    });
    add(priorFindings.unverified > 0 ? 1 : 0, {
      code: "prior_findings_unverified",
      count: priorFindings.unverified,
    });
  }
  if (change) {
    const areas = sensitiveChangeAreas(change.paths);
    add(
      Math.min(
        areas.reduce((sum, area) => sum + areaWeights[area], 0),
        maxSensitivePoints,
      ),
      { code: "sensitive_paths", areas },
    );
    const large = change.changedLines >= largeChangeLines;
    const medium =
      change.partial === true ||
      change.changedLines >= mediumChangeLines ||
      change.changedFiles >= mediumChangeFiles;
    add(large ? 2 : medium ? 1 : 0, {
      code: "large_change",
      size: large ? "large" : "sizable",
      changedLines: change.changedLines,
      changedFiles: change.changedFiles,
      partial: change.partial === true,
    });
  }

  const points = factors.reduce((sum, factor) => sum + factor.points, 0);
  let score: MergeRiskScore =
    points === 0 ? 5 : points <= 2 ? 4 : points <= 4 ? 3 : points <= 7 ? 2 : 1;
  // Hard caps: a critical finding is never mergeable-looking, and an incomplete
  // review cannot claim a low risk it did not measure.
  if (findings.critical > 0) score = 1;
  else if (incomplete && score > 3) score = 3;

  // Stable order: heavier factors first; ties keep the declaration order above.
  const reasons: MergeRiskReason[] = factors
    .map((factor, index) => ({ ...factor, index }))
    .sort(
      (left, right) => right.points - left.points || left.index - right.index,
    )
    .slice(0, 3)
    .map((factor) => factor.reason);
  // Reassuring context only explains a good score; it never dilutes a bad one.
  // Scores of 4-5 imply no critical/major finding and a complete review.
  const reassuring = score >= 4;
  if (reassuring && reasons.length < 3)
    reasons.push({ code: "no_blocking_findings" });
  if (
    reassuring &&
    reasons.length < 3 &&
    (priorFindings?.fixesVerified ?? 0) > 0
  )
    reasons.push({
      code: "prior_fixes_verified",
      count: priorFindings!.fixesVerified,
    });
  if (
    reassuring &&
    reasons.length < 3 &&
    change &&
    change.partial !== true &&
    change.changedLines < smallChangeLines &&
    change.changedFiles < mediumChangeFiles
  )
    reasons.push({ code: "small_change", changedLines: change.changedLines });

  return {
    policyVersion: mergeRiskPolicyVersion,
    score,
    level: levelByScore[score],
    reasons,
  };
}

export function formatMergeRiskReason(reason: MergeRiskReason): string {
  switch (reason.code) {
    case "critical_findings":
      return `${reason.count} critical ${plural(reason.count, "finding")}`;
    case "major_findings":
      return `${reason.count} major ${plural(reason.count, "finding")}`;
    case "minor_findings":
      return `${reason.count} minor ${plural(reason.count, "finding")}`;
    case "review_incomplete":
      return "review did not cover every required part";
    case "large_change":
      return `${reason.size} change: ${
        reason.partial && reason.size === "sizable"
          ? `${reason.changedFiles} ${plural(reason.changedFiles, "file")}, some diffs too large to measure`
          : `${reason.changedLines.toLocaleString("en-US")}${reason.partial ? "+" : ""} lines in ${reason.changedFiles} ${plural(reason.changedFiles, "file")}`
      }`;
    case "sensitive_paths":
      return `touches ${joinList(reason.areas.map((area) => areaLabels[area]))}`;
    case "prior_findings_open":
      return `${reason.count} previous ${plural(reason.count, "finding")} still open`;
    case "prior_findings_unverified":
      return `${reason.count} previous ${plural(reason.count, "finding")} not verified as fixed`;
    case "prior_fixes_verified":
      return `${reason.count} previous ${plural(reason.count, "fix", "fixes")} verified`;
    case "no_blocking_findings":
      return "no critical or major findings";
    case "small_change":
      return `small change (${reason.changedLines} ${plural(reason.changedLines, "line")})`;
  }
}

/** Sensitive areas touched by the given repository paths, in display order. */
export function sensitiveChangeAreas(
  paths: readonly string[],
): SensitiveChangeArea[] {
  const found = new Set<SensitiveChangeArea>();
  for (const path of paths) {
    for (const area of classifySensitivePath(path)) found.add(area);
  }
  return areaOrder.filter((area) => found.has(area));
}

const lockfiles = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "deno.lock",
  "cargo.lock",
  "gemfile.lock",
  "poetry.lock",
  "pipfile.lock",
  "uv.lock",
  "pdm.lock",
  "composer.lock",
  "go.sum",
  "pubspec.lock",
  "podfile.lock",
  "package.resolved",
  "packages.lock.json",
  "gradle.lockfile",
  "flake.lock",
  "mix.lock",
]);
const ciFiles = new Set([
  ".gitlab-ci.yml",
  ".gitlab-ci.yaml",
  "jenkinsfile",
  "azure-pipelines.yml",
  "azure-pipelines.yaml",
  "bitbucket-pipelines.yml",
  ".travis.yml",
  "cloudbuild.yaml",
  "cloudbuild.yml",
]);
const ciDirectories = [
  ".github/workflows/",
  ".github/actions/",
  ".gitlab/ci/",
  ".circleci/",
  ".buildkite/",
];
const secretFiles = new Set([
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".htpasswd",
  "id_rsa",
  "id_ed25519",
  "kubeconfig",
]);
const secretExtensions = /\.(?:pem|key|p12|pfx|jks|keystore|asc|gpg)$/u;
// Tokens are matched as whole words of a path segment, so `author.ts` or
// `oauthless` do not count as authentication while `auth-guard.ts` does.
const authWords = new Set([
  "auth",
  "authn",
  "authz",
  "authentication",
  "authorization",
  "oauth",
  "oauth2",
  "oidc",
  "saml",
  "sso",
  "login",
  "signin",
  "session",
  "sessions",
  "jwt",
  "rbac",
  "acl",
  "permission",
  "permissions",
  "passport",
]);
const paymentWords = new Set([
  "payment",
  "payments",
  "billing",
  "checkout",
  "invoice",
  "invoices",
  "stripe",
  "paypal",
  "braintree",
  "refund",
  "refunds",
]);
const migrationDirectories = new Set([
  "migration",
  "migrations",
  "migrate",
  "alembic",
  "flyway",
  "liquibase",
]);
const secretWords = new Set(["secret", "secrets", "credential", "credentials"]);

export function classifySensitivePath(path: string): SensitiveChangeArea[] {
  const normalized = path.trim().replaceAll("\\", "/").replace(/^\.\//u, "");
  const lower = normalized.toLowerCase();
  const segments = lower.split("/").filter(Boolean);
  const basename = segments.at(-1) ?? "";
  // camelCase boundaries become word boundaries before lowercasing.
  const words = new Set(
    normalized
      .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/u)
      .filter(Boolean),
  );
  const areas: SensitiveChangeArea[] = [];
  const has = (vocabulary: ReadonlySet<string>) => {
    for (const word of words) if (vocabulary.has(word)) return true;
    return false;
  };

  if (
    basename === ".env" ||
    basename.startsWith(".env.") ||
    secretFiles.has(basename) ||
    secretExtensions.test(basename) ||
    has(secretWords)
  )
    areas.push("secrets");
  if (has(authWords)) areas.push("auth");
  if (has(paymentWords)) areas.push("payments");
  if (
    segments
      .slice(0, -1)
      .some((segment) => migrationDirectories.has(segment)) ||
    basename === "schema.prisma"
  )
    areas.push("migrations");
  if (
    ciFiles.has(basename) ||
    ciDirectories.some((directory) => lower.startsWith(directory))
  )
    areas.push("ci");
  if (lockfiles.has(basename)) areas.push("lockfile");
  return areas;
}

function assertCounts(values: readonly number[]): void {
  if (values.some((value) => !Number.isSafeInteger(value) || value < 0))
    throw new Error("merge_risk_input_invalid");
}

function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return count === 1 ? singular : pluralForm;
}

function joinList(values: readonly string[]): string {
  if (values.length <= 2) return values.join(" and ");
  return `${values.slice(0, -1).join(", ")} and ${values.at(-1)}`;
}
