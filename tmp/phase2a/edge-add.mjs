// Add declared use edges to the web profile without reordering existing ones:
// a new edge goes after the last edge with the same `from` whose `to` sorts below it.
// usage: node tmp/phase2a/edge-add.mjs from:to ...
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const p = "apps/web/architecture/consumer-module-profile.json";
const profile = JSON.parse(readFileSync(p, "utf8"));
// Order the current edges as in HEAD (undo any earlier full re-sort), extras keep their relative order.
const head = JSON.parse(execFileSync("git", ["show", `HEAD:${p}`], { encoding: "utf8" })).useEdges.map((e) => `${e.from}\0${e.to}`);
const rank = new Map(head.map((k, i) => [k, i]));
const current = profile.useEdges.filter((e) => rank.has(`${e.from}\0${e.to}`)).sort((a, b) => rank.get(`${a.from}\0${a.to}`) - rank.get(`${b.from}\0${b.to}`));
const extras = [...profile.useEdges.filter((e) => !rank.has(`${e.from}\0${e.to}`)), ...process.argv.slice(2).map((pair) => { const [from, to] = pair.split(":"); return { from, to }; })];
for (const edge of extras) {
  if (current.some((e) => e.from === edge.from && e.to === edge.to)) throw new Error(`exists ${edge.from}:${edge.to}`);
  let at = -1;
  current.forEach((e, i) => { if (e.from === edge.from && e.to < edge.to) at = i; });
  if (at === -1) at = current.findIndex((e) => e.from === edge.from) - 1;
  if (at < -1) throw new Error(`no edges from ${edge.from}; place by hand`);
  current.splice(at + 1, 0, edge);
}
profile.useEdges = current;
writeFileSync(p, `${JSON.stringify(profile, null, 2)}\n`);
