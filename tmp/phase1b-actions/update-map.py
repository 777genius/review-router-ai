#!/usr/bin/env python3
"""Record the actions.ts split (phase 1b) in apps/web/architecture/feature-map.json.

usage: update-map.py <stage>. Starts from the map at BASE and applies every
stage <= <stage>, so a rerun is idempotent.
"""
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
BASE = "2a59fb16a"
MAP = ROOT / "apps/web/architecture/feature-map.json"
stage = int(sys.argv[1])
data = json.loads(
    subprocess.check_output(["git", "show", f"{BASE}:apps/web/architecture/feature-map.json"], cwd=ROOT)
)
entries = data["entries"]

F = "src/features"
CODEX = f"{F}/codex-oauth-rotating/adapters"
modules = {
    1: {
        f"{F}/dashboard-navigation/adapters/server/dashboard-mutation-navigation.ts": "dashboard-navigation",
        f"{F}/dashboard-mutations/application/workflow-provisioning-outcome-params.ts": "dashboard-mutations",
        f"{F}/hosted-account-pool/adapters/server/hosted-pool-dashboard-dependencies.ts": "hosted-account-pool",
        f"{CODEX}/server/dashboard-setup-provisioning.ts": "codex-oauth-rotating",
    },
    2: {f"{F}/hosted-account-pool/adapters/actions/hosted-pool-account-actions.ts": "hosted-account-pool"},
    3: {
        f"{F}/repository/adapters/actions/installation-sync-actions.ts": "repository",
        f"{F}/repository/adapters/actions/outbox-retry-actions.ts": "repository",
        f"{F}/repository/adapters/actions/repository-access-actions.ts": "repository",
    },
    4: {f"{F}/memory/adapters/actions/memory-item-actions.ts": "memory"},
    5: {
        f"{F}/provider-setup/adapters/actions/org-ruleset-actions.ts": "provider-setup",
        f"{F}/provider-setup/adapters/actions/provider-secret-check-actions.ts": "provider-setup",
        f"{F}/provider-setup/adapters/actions/review-config-actions.ts": "provider-setup",
    },
    6: {
        f"{CODEX}/actions/provider-secret-setup-actions.ts": "codex-oauth-rotating",
        f"{CODEX}/actions/repository-session-source-actions.ts": "codex-oauth-rotating",
        f"{CODEX}/actions/setup-pull-request-actions.ts": "codex-oauth-rotating",
        f"{CODEX}/actions/setup-pull-request-merge-actions.ts": "codex-oauth-rotating",
    },
}
# Moved hub tests: old key -> (owner, target, testHow)
tests = {
    4: {
        "app/dashboard/actions-memory-pause.test.ts": (
            "memory",
            f"{F}/memory/adapters/actions/memory-item-actions.test.ts",
            "stem",
        ),
    },
    6: {
        "app/dashboard/actions-codex-rotating-contract.test.ts": (
            "codex-oauth-rotating",
            f"{CODEX}/actions/codex-rotating-actions-contract.test.ts",
            "override",
        ),
        "app/dashboard/actions-hosted-workflow-recovery.test-support.test.ts": (
            "codex-oauth-rotating",
            f"{CODEX}/actions/hosted-workflow-recovery.test-support.test.ts",
            "override",
        ),
        "app/dashboard/actions-hosted-workflow-recovery.test-support.ts": (
            "codex-oauth-rotating",
            f"{CODEX}/actions/hosted-workflow-recovery.test-support.ts",
            "override",
        ),
        "app/dashboard/actions-hosted-workflow-recovery.test.ts": (
            "codex-oauth-rotating",
            f"{CODEX}/actions/hosted-workflow-recovery.test.ts",
            "imports",
        ),
        "app/dashboard/actions-workflow-provisioning-recovery.test.ts": (
            "codex-oauth-rotating",
            f"{CODEX}/actions/workflow-provisioning-recovery.test.ts",
            "imports",
        ),
    },
}
resolutions = {
    5: [
        {
            "edge": "repository (repository-policy-editor.tsx, dashboard-org-ruleset-card.tsx) -> provider-setup/adapters/actions/{review-config-actions,org-ruleset-actions}.ts",
            "phase": 3,
            "action": "the review-config and org-ruleset server actions moved out of the actions.ts hub need provider-setup server code (dashboard-provider-selections, dashboard-github-verification), so they live in provider-setup while their forms stay in repository; the edge was hidden in the hub before phase 1b. Move the shared provider selection and organization plan checks below repository and the actions into repository, or let the workspace composition pass the actions to the forms",
        },
    ],
    6: [
        {
            "edge": "repository (repository-setup-action-button.tsx, repository-setup-status-refresher.tsx) -> codex-oauth-rotating/adapters/actions/setup-pull-request{,-merge}-actions.ts",
            "phase": 3,
            "action": "the setup pull request actions moved out of the actions.ts hub need codex-oauth-rotating and provider-setup server code (runtime migration, namespace activation, writer schema policy, review-configuration validation), so they live in codex-oauth-rotating while the setup panel stays in repository; the edge was hidden in the hub before phase 1b. Move the setup provisioning core below repository (workflow-provisioning) with the Codex-specific steps injected, or let the workspace composition pass the actions to the panel",
        },
    ],
}

HUB = "app/dashboard/actions.ts"
if stage >= 6:
    if entries.get(HUB, {}).get("feature") != "SPLIT":
        sys.exit(f"{HUB} is not a SPLIT entry")
    del entries[HUB]
    data["splitHubs"] = [hub for hub in data["splitHubs"] if hub != HUB]

for s in range(1, stage + 1):
    for key, (feature, target, how) in tests.get(s, {}).items():
        if entries.get(key, {}).get("feature") != "SPLIT":
            sys.exit(f"{key} is not a SPLIT test entry")
        entries[key] = {"feature": feature, "sub": None, "kind": "test", "target": target, "testHow": how}
    data["resolutions"].extend(resolutions.get(s, []))

# Entries are three sorted runs: production modules/routes, tests, assets.
keys = list(entries)
kinds = [entries[key]["kind"] for key in keys]
first_test = kinds.index("test")
first_asset = next(i for i, kind in enumerate(kinds) if kind == "asset" and i > first_test)
production, test_run, assets = keys[:first_test], keys[first_test:first_asset], keys[first_asset:]
if any(entries[key]["kind"] == "test" for key in production) or any(
    entries[key]["kind"] != "test" for key in test_run
):
    sys.exit("unexpected entry runs")

new = {}
for s in range(1, stage + 1):
    for key, feature in modules.get(s, {}).items():
        if key in entries:
            sys.exit(f"{key} already mapped")
        new[key] = {"feature": feature, "sub": None, "kind": "module", "target": key}


def merged(run, additions):
    out = list(run)
    for key in sorted(additions):
        index = next((i for i, existing in enumerate(out) if existing > key), len(out))
        out.insert(index, key)
    return out


ordered = merged(production, new) + test_run + assets
all_entries = {**entries, **new}
data["entries"] = {key: all_entries[key] for key in ordered}
MAP.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
print(f"stage {stage}: entries {len(json.loads(subprocess.check_output(['git', 'show', f'{BASE}:apps/web/architecture/feature-map.json'], cwd=ROOT))['entries'])} -> {len(data['entries'])}")
