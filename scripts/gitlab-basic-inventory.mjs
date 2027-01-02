import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const evidenceStates = ["confirmed", "absent", "unknown"];
const variableNames = [
  "REVIEWROUTER_GITLAB_TOKEN",
  "CODEX_AUTH_JSON",
  "REVIEWROUTER_API_URL",
  "REVIEWROUTER_ID_TOKEN_AUDIENCE",
];

function record(value, keys) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key)) ||
    keys.some((key) => !Object.hasOwn(value, key))
  ) {
    throw new Error("gitlab_inventory_invalid_metadata");
  }
}

/** Offline metadata only. This report never authorizes mutation or removal. */
export function inventoryReport(input) {
  record(input, ["version", "projects"]);
  if (input.version !== 1 || !Array.isArray(input.projects)) {
    throw new Error("gitlab_inventory_invalid_metadata");
  }
  const seen = new Set();
  const projects = input.projects.map((row) => {
    record(row, [
      "reference",
      "managed",
      "basic",
      "disabled",
      "jobs",
      "scopesReviewed",
      "includesReviewed",
      "variables",
    ]);
    if (
      typeof row.reference !== "string" ||
      !/^[a-zA-Z0-9_.:-]{1,120}$/.test(row.reference) ||
      seen.has(row.reference) ||
      ![row.managed, row.basic, row.disabled].every((state) =>
        evidenceStates.includes(state),
      ) ||
      !["none", "active", "pending", "unknown"].includes(row.jobs) ||
      typeof row.scopesReviewed !== "boolean" ||
      typeof row.includesReviewed !== "boolean" ||
      !Array.isArray(row.variables)
    ) {
      throw new Error("gitlab_inventory_invalid_metadata");
    }
    seen.add(row.reference);
    for (const variable of row.variables) {
      record(variable, ["name", "scope", "otherConsumers"]);
      if (
        !variableNames.includes(variable.name) ||
        !["project", "group", "instance"].includes(variable.scope) ||
        !["yes", "no", "unknown"].includes(variable.otherConsumers)
      ) {
        throw new Error("gitlab_inventory_invalid_metadata");
      }
    }
    let classification = "unknown";
    if (row.managed === "confirmed" && row.basic === "confirmed") {
      classification = "mixed";
    } else if (row.disabled !== "confirmed") {
      if (row.managed === "confirmed" && row.basic === "absent")
        classification = "managed";
      if (row.basic === "confirmed" && row.managed === "absent")
        classification = "basic";
    } else if (
      row.managed === "absent" &&
      row.basic === "absent" &&
      row.jobs === "none" &&
      row.scopesReviewed &&
      row.includesReviewed
    ) {
      classification = "disabled_remnant";
    }
    const blockers = [];
    if (["unknown", "mixed"].includes(classification))
      blockers.push("resolve_installation_evidence");
    if (!row.scopesReviewed)
      blockers.push("review_project_and_ancestor_scopes");
    if (!row.includesReviewed) blockers.push("review_effective_ci_includes");
    if (row.jobs !== "none")
      blockers.push("reconcile_active_pending_or_unknown_jobs");
    const preserveVariables = row.variables.filter(
      (variable) =>
        variable.otherConsumers !== "no" ||
        ["REVIEWROUTER_API_URL", "REVIEWROUTER_ID_TOKEN_AUDIENCE"].includes(
          variable.name,
        ),
    );
    return {
      reference: row.reference,
      classification,
      blockers,
      preserveVariables,
      disposition: "retain_until_owner_verified_migration",
    };
  });
  return { version: 1, projects, removalAuthorized: false };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    if (process.argv.length !== 3) throw new Error("usage");
    const report = inventoryReport(
      JSON.parse(await readFile(process.argv[2], "utf8")),
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch {
    // Never echo malformed JSON, extra keys, source paths or secret values.
    process.stderr.write(
      "gitlab_inventory_invalid_input: expected one sanitized v1 metadata file\n",
    );
    process.exitCode = 1;
  }
}
