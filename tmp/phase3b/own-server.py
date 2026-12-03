# Route an interface file's imports of its own server adapters through the feature's server.ts.
#   python3 tmp/phase3b/own-server.py <feature> <importer-rel-to-feature> <adapter-rel-to-feature> name...
import json, re, subprocess, sys
REPO = "/Users/belief/.codex/worktrees/frontend-feature-slices/review-router"
feature, importer, adapter, *names = sys.argv[1:]
F = f"apps/web/src/features/{feature}"
server = f"{REPO}/{F}/server.ts"
s = open(server).read()
spec = "./" + adapter.removesuffix(".tsx").removesuffix(".ts")
m = re.search(r'export \{([^}]*)\} from "' + re.escape(spec) + r'";\n', s)
have = set()
if m:
    have = {n.strip() for n in m.group(1).split(",") if n.strip()}
missing = [n for n in names if n not in have]
if missing:
    if m:
        allnames = sorted(have | set(missing))
        s = s.replace(m.group(0), "export { " + ", ".join(allnames) + f' }} from "{spec}";\n')
    else:
        s = s.rstrip("\n") + "\nexport { " + ", ".join(sorted(missing)) + f' }} from "{spec}";\n'
    open(server, "w").write(s)
json.dump({
    "names": names,
    "from": [f"{F}/{adapter}"],
    "rules": [{"prefix": "", "target": f"{F}/server.ts"}],
    "scope": [f"{F}/{importer}"],
}, open(f"{REPO}/tmp/phase3b/specs/own-server.json", "w"))
print(subprocess.run(["node", "tmp/phase3b/redirect.ts", "tmp/phase3b/specs/own-server.json"], cwd=REPO, capture_output=True, text=True).stdout)
