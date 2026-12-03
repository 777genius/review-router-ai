# Phase 3b import tidy for files touched by redirect.ts:
#  1) drop the blank line left where an import statement was removed (diff vs HEAD),
#  2) merge named imports of the same specifier and the same type-ness into the first one.
#   python3 tmp/phase3b/tidy-imports.py <file> ...
import re
import subprocess
import sys

REPO = "/Users/belief/.codex/worktrees/frontend-feature-slices/review-router"
IMPORT = re.compile(r'^import (type )?\{([^}]*)\} from "([^"]+)";\n', re.M)


def removed_blank_lines(path):
    """1-based line numbers of blank lines that replaced removed import lines."""
    out = subprocess.run(
        ["git", "diff", "-U0", "HEAD", "--", path],
        cwd=REPO, capture_output=True, text=True,
    ).stdout
    lines = []
    hunk = re.compile(r"^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")
    cur = None
    removed = []
    added = []
    for line in out.splitlines() + ["@@ -0 +0 @@"]:
        m = hunk.match(line)
        if m:
            if cur is not None and removed and added == [""] and all(
                r.startswith("import") or r.startswith("  ") or r.startswith("}")
                for r in removed
            ):
                lines.append(cur)
            cur = int(m.group(2))
            removed, added = [], []
            continue
        if line.startswith("-") and not line.startswith("---"):
            removed.append(line[1:])
        elif line.startswith("+") and not line.startswith("+++"):
            added.append(line[1:])
    return lines


def estimate(line, count):
    """Lines prettier prints for one named import (print width 80)."""
    return 1 if len(line) - 1 <= 80 or count == 1 else count + 2


def fold_types(src):
    """Fold `import type { A }` into a value import `import { b }` of the same specifier."""
    by_spec = {}
    for m in IMPORT.finditer(src):
        by_spec.setdefault(m.group(3), []).append(m)
    out = src
    for spec, ms in by_spec.items():
        values = [m for m in ms if not m.group(1)]
        types = [m for m in ms if m.group(1)]
        if not values or not types:
            continue
        names = [n.strip() for n in values[0].group(2).split(",") if n.strip()]
        for m in types:
            for n in m.group(2).split(","):
                n = n.strip()
                if n and f"type {n}" not in names and n not in names:
                    names.append(f"type {n}")
        folded = f'import {{ {", ".join(names)} }} from "{spec}";\n'
        if estimate(folded, len(names)) >= sum(m.group(0).count("\n") for m in values[:1] + types):
            continue
        for m in types:
            out = out.replace(m.group(0), "", 1)
        out = out.replace(values[0].group(0), folded, 1)
    return out


def merge(src):
    seen = {}
    out = src
    for m in list(IMPORT.finditer(src)):
        key = (m.group(1) or "", m.group(3))
        seen.setdefault(key, []).append(m)
    for key, ms in seen.items():
        if len(ms) < 2:
            continue
        names = []
        for m in ms:
            for n in m.group(2).split(","):
                n = n.strip()
                if n and n not in names:
                    names.append(n)
        first = ms[0]
        merged = f'import {key[0]}{{ {", ".join(names)} }} from "{key[1]}";\n'
        if estimate(merged, len(names)) >= sum(m.group(0).count("\n") for m in ms):
            continue
        # replace later ones with nothing, first one with merged (process from the end)
        for m in reversed(ms[1:]):
            text = m.group(0)
            idx = out.rfind(text)
            out = out[:idx] + out[idx + len(text):]
        out = out.replace(first.group(0), merged, 1)
    return out


for path in sys.argv[1:]:
    full = f"{REPO}/{path}"
    src = open(full).read()
    lines = src.split("\n")
    for n in sorted(removed_blank_lines(path), reverse=True):
        if 0 < n <= len(lines) and lines[n - 1] == "":
            del lines[n - 1]
    src = fold_types(merge("\n".join(lines)))
    open(full, "w").write(src)
