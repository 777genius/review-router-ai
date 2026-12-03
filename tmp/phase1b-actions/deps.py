#!/usr/bin/env python3
"""Per-declaration feature dependencies (direct + transitive through helpers)."""
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
a = json.loads((ROOT / "tmp/phase1b-actions/analysis.json").read_text())
fmap = json.loads((ROOT / "apps/web/architecture/feature-map.json").read_text())
order = {f["name"]: f["order"] for f in fmap["features"]}


def feature_of(spec):
    m = re.search(r"src/features/([^/]+)/", spec)
    if m:
        return m.group(1)
    if "src/platform/" in spec:
        return "platform"
    return None


decls = {d["name"]: d for d in a["decls"]}


def direct(d):
    out = {}
    for imp in d["usesImports"]:
        f = feature_of(imp["specifier"])
        if f:
            out.setdefault(f, set()).add(imp["name"] + (" (type)" if imp["isType"] else ""))
    return out


def closure(name, seen=None):
    seen = seen if seen is not None else set()
    if name in seen:
        return seen
    seen.add(name)
    for u in decls[name]["usesTop"]:
        closure(u, seen)
    return seen


for d in a["decls"]:
    if d["name"] == "<directive>":
        continue
    cl = closure(d["name"])
    feats = {}
    for n in cl:
        for f, names in direct(decls[n]).items():
            feats.setdefault(f, set()).update(names)
    top = max((order.get(f, -1) for f in feats), default=-1)
    tag = "E" if d["exported"] else " "
    fs = ", ".join(f"{f}[{order.get(f, '-')}]" for f in sorted(feats, key=lambda f: order.get(f, -1)))
    print(f"{tag} {d['name']} ({d['lines']}): max={top} :: {fs}")
