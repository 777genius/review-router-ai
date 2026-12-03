// Points consumers of apps/web/app/dashboard/actions.ts at the modules that
// own each name at a stage (phase 1b):
//   node tmp/phase1b-actions/rewrite-consumers.mjs <stage> [file...]
// Rewrites only `import {..} from "<hub>"` declarations and
// `vi.mock("<hub>", () => ({..}))` calls: each is split by the owning module
// of its names, in first-use order, with the original specifier style. Names
// still in the hub keep the hub specifier.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { HUB, parse } from "./lib.mjs";

const [stageArg, ...only] = process.argv.slice(2);
const stage = Number(stageArg);
const { locations } = JSON.parse(readFileSync(`tmp/phase1b-actions/locations-${stage}.json`, "utf8"));
const hubNoExt = HUB.replace(/\.ts$/u, "");

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/u.test(entry.name)) out.push(full);
  }
  return out;
}
const files = only.length > 0 ? only : walk("apps/web", []);

const resolves = (file, spec) =>
  spec.startsWith(".") && path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) === hubNoExt;
const specFor = (file, module) => {
  let rel = path.posix.relative(path.posix.dirname(file), module.replace(/\.ts$/u, ""));
  if (!rel.startsWith(".")) rel = `./${rel}`;
  return rel;
};
const owner = (name) => {
  const module = locations[name];
  if (module === undefined) throw new Error(`no location for ${name}`);
  return module;
};

let touched = 0;
for (const file of files) {
  const source = readFileSync(file, "utf8");
  if (!source.includes("actions")) continue;
  const program = parse(file, source);
  const edits = [];
  for (const node of program.body) {
    if (node.type === "ImportDeclaration" && resolves(file, node.source.value)) {
      const groups = new Map();
      for (const spec of node.specifiers) {
        if (spec.type !== "ImportSpecifier") throw new Error(`${file}: unsupported import`);
        const module = owner(spec.imported.name);
        if (!groups.has(module)) groups.set(module, []);
        groups.get(module).push(source.slice(spec.start, spec.end));
      }
      const kind = node.importKind === "type" ? "import type" : "import";
      const text = [...groups]
        .map(([module, specs]) => `${kind} { ${specs.join(", ")} } from "${module === HUB ? node.source.value : specFor(file, module)}";`)
        .join("\n");
      edits.push([node.start, node.end, text]);
    }
    const call = node.type === "ExpressionStatement" ? node.expression : null;
    if (
      call?.type === "CallExpression" &&
      call.callee.type === "MemberExpression" &&
      call.callee.object.name === "vi" &&
      call.callee.property.name === "mock" &&
      call.arguments[0]?.type === "Literal" &&
      resolves(file, call.arguments[0].value)
    ) {
      const factory = call.arguments[1];
      const object = factory?.body?.type === "ParenthesizedExpression" ? factory.body.expression : factory?.body;
      if (factory?.type !== "ArrowFunctionExpression" || object?.type !== "ObjectExpression" || factory.async)
        throw new Error(`${file}: unsupported vi.mock factory for the hub`);
      const groups = new Map();
      for (const property of object.properties) {
        if (property.type !== "Property" || property.computed) throw new Error(`${file}: unsupported mock property`);
        const module = owner(property.key.name);
        if (!groups.has(module)) groups.set(module, []);
        groups.get(module).push(source.slice(property.start, property.end));
      }
      const text = [...groups]
        .map(
          ([module, props]) =>
            `vi.mock("${module === HUB ? call.arguments[0].value : specFor(file, module)}", () => ({\n${props.map((p) => `  ${p},`).join("\n")}\n}));`,
        )
        .join("\n");
      edits.push([node.start, node.end, text]);
    }
  }
  if (edits.length === 0) continue;
  let next = source;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0]))
    next = next.slice(0, start) + text + next.slice(end);
  if (next !== source) {
    writeFileSync(file, next);
    touched += 1;
    console.log(file);
  }
}
console.log(`rewrote ${touched} file(s)`);
