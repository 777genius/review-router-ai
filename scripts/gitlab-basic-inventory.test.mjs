import assert from "node:assert/strict";
import { test } from "node:test";
import { inventoryReport } from "./gitlab-basic-inventory.mjs";

function report(overrides = {}) {
  return inventoryReport({
    version: 1,
    projects: [
      {
        reference: "test-project-1",
        managed: "absent",
        basic: "unknown",
        disabled: "absent",
        jobs: "none",
        scopesReviewed: true,
        includesReviewed: true,
        variables: [],
        ...overrides,
      },
    ],
  });
}

test("missing managed evidence never implies Basic", () => {
  assert.equal(report().projects[0].classification, "unknown");
  assert.deepEqual(report().projects[0].blockers, [
    "resolve_installation_evidence",
  ]);
});

test("confirmed paths distinguish Basic, managed and mixed", () => {
  assert.equal(
    report({ basic: "confirmed" }).projects[0].classification,
    "basic",
  );
  assert.equal(
    report({ managed: "confirmed", basic: "absent" }).projects[0]
      .classification,
    "managed",
  );
  assert.equal(
    report({ managed: "confirmed", basic: "confirmed" }).projects[0]
      .classification,
    "mixed",
  );
  assert.equal(
    report({ managed: "confirmed", basic: "unknown" }).projects[0]
      .classification,
    "unknown",
  );
});

test("disabled remnant needs resolved jobs, includes and ancestor scopes", () => {
  const disabled = { disabled: "confirmed", basic: "absent" };
  assert.equal(report(disabled).projects[0].classification, "disabled_remnant");
  for (const change of [
    { jobs: "unknown" },
    { jobs: "active" },
    { jobs: "pending" },
    { scopesReviewed: false },
    { includesReviewed: false },
  ]) {
    assert.equal(
      report({ ...disabled, ...change }).projects[0].classification,
      "unknown",
    );
  }
  assert.equal(
    report({ ...disabled, basic: "confirmed" }).projects[0].classification,
    "unknown",
  );
});

test("group dependencies and shared managed settings are preserved", () => {
  const variables = [
    { name: "CODEX_AUTH_JSON", scope: "group", otherConsumers: "yes" },
    {
      name: "REVIEWROUTER_GITLAB_TOKEN",
      scope: "project",
      otherConsumers: "unknown",
    },
    { name: "REVIEWROUTER_API_URL", scope: "project", otherConsumers: "no" },
    {
      name: "REVIEWROUTER_ID_TOKEN_AUDIENCE",
      scope: "group",
      otherConsumers: "no",
    },
  ];
  const result = report({ basic: "confirmed", variables });
  assert.deepEqual(result.projects[0].preserveVariables, variables);
  assert.equal(result.removalAuthorized, false);
  assert.equal(report({ basic: "confirmed" }).removalAuthorized, false);
});

test("rejects secret fields and malformed evidence without echoing input", () => {
  for (const overrides of [
    { token: "secret-value" },
    { basic: true },
    {
      variables: [
        {
          name: "CODEX_AUTH_JSON",
          scope: "group",
          otherConsumers: "no",
          value: "secret-value",
        },
      ],
    },
    { reference: "project\nsecret-value" },
  ]) {
    assert.throws(() => report(overrides), {
      message: "gitlab_inventory_invalid_metadata",
    });
  }
  assert.throws(
    () =>
      inventoryReport({ version: 1, projects: [], secrets: "secret-value" }),
    { message: "gitlab_inventory_invalid_metadata" },
  );
  const row = {
    reference: "same",
    managed: "absent",
    basic: "unknown",
    disabled: "unknown",
    jobs: "none",
    scopesReviewed: true,
    includesReviewed: true,
    variables: [],
  };
  assert.throws(() => inventoryReport({ version: 1, projects: [row, row] }), {
    message: "gitlab_inventory_invalid_metadata",
  });
});
