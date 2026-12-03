#!/usr/bin/env python3
"""Record the dashboard-copy split in apps/web/architecture/feature-map.json."""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
MAP = ROOT / "apps/web/architecture/feature-map.json"
data = json.loads(MAP.read_text())
entries = data["entries"]

HUB = "app/dashboard/dashboard-copy.ts"
HUB_TEST = "app/dashboard/dashboard-copy.test.ts"
for key in (HUB, HUB_TEST):
    if entries.get(key, {}).get("feature") != "SPLIT":
        sys.exit(f"{key} is not a SPLIT entry")
data["splitHubs"] = [hub for hub in data["splitHubs"] if hub != HUB]

ACCESS = "app/dashboard/dashboard-repository-access-copy.ts"
entries[ACCESS] = {
    "feature": "dashboard-mutations",
    "sub": None,
    "kind": "module",
    "target": "src/features/dashboard-mutations/application/dashboard-repository-access-copy.ts",
}

F = "src/features"
modules = {
    f"{F}/auth/application/csv-env.ts": "auth",
    f"{F}/dashboard-mutations/application/dashboard-error-copy.ts": "dashboard-mutations",
    f"{F}/dashboard-mutations/application/dashboard-notice-copy.ts": "dashboard-mutations",
    f"{F}/dashboard-navigation/application/memory-error-codes.ts": "dashboard-navigation",
    f"{F}/provider-setup/application/provider-secret-check-errors.ts": "provider-setup",
    f"{F}/repository/application/org-ruleset-copy.ts": "repository",
    f"{F}/repository/application/repository-setup-copy.ts": "repository",
    f"{F}/source-connections/application/source-installation-copy.ts": "source-connections",
}
tests = {
    f"{F}/dashboard-mutations/application/dashboard-error-copy.test.ts": "dashboard-mutations",
    f"{F}/dashboard-mutations/application/dashboard-repository-access-copy.test.ts": "dashboard-mutations",
}

# Entries are three sorted runs: production modules/routes, tests, assets.
keys = [key for key in entries if key not in (HUB, HUB_TEST)]
kinds = [entries[key]["kind"] for key in keys]
first_test = kinds.index("test")
first_asset = next(i for i, kind in enumerate(kinds) if kind == "asset" and i > first_test)
production, test_run, assets = keys[:first_test], keys[first_test:first_asset], keys[first_asset:]
if any(entries[key]["kind"] == "test" for key in production) or any(
    entries[key]["kind"] != "test" for key in test_run
):
    sys.exit("unexpected entry runs")

new = {}
for key, feature in modules.items():
    if key in entries:
        sys.exit(f"{key} already mapped")
    new[key] = {"feature": feature, "sub": None, "kind": "module", "target": key}
for key, feature in tests.items():
    if key in entries:
        sys.exit(f"{key} already mapped")
    new[key] = {"feature": feature, "sub": None, "kind": "test", "target": key, "testHow": "stem"}


def merged(run, additions):
    out = list(run)
    for key in sorted(additions):
        index = next((i for i, existing in enumerate(out) if existing > key), len(out))
        out.insert(index, key)
    return out


ordered = merged(production, modules) + merged(test_run, tests) + assets
all_entries = {**entries, **new}
data["entries"] = {key: all_entries[key] for key in ordered}
MAP.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
print(f"entries: {len(entries)} -> {len(data['entries'])}")
