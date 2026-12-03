#!/usr/bin/env bash
# usage: tmp/phase2b/run-feature.sh <feature>   (applies thin-route to every spec line of the feature, adds map entries, prettier)
set -euo pipefail
cd "$(dirname "$0")/../.."
feature="$1"
targets=()
routes=()
while read -r f r t; do
  [ "$f" = "$feature" ] || continue
  route="apps/web/app/$r/route.ts"
  target="apps/web/src/features/$f/adapters/inbound-http/$t.ts"
  node tmp/phase2b/thin-route.mjs "$route" "$target" >/dev/null
  routes+=("$route"); targets+=("$target")
done < <(grep -v '^#' tmp/phase2b/spec.txt)
node tmp/phase2a/map-add.mjs "$feature" module "${targets[@]}"
pnpm exec prettier --write --log-level warn "${routes[@]}" "${targets[@]}" apps/web/architecture/feature-map.json
specs=()
for i in "${!routes[@]}"; do specs+=("${routes[$i]}=${targets[$i]}"); done
node tmp/phase2b/verify-routes.mjs HEAD "${specs[@]}"
