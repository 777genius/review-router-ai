// Every module that holds code of the former actions.ts hub must match the
// native-accounts-browser pull_request path filter.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { globToRegExp } from "../codemod/lib.mjs";
import { plan } from "./plan.mjs";
const require = createRequire(`${process.cwd()}/package.json`);
const YAML = require("yaml");
const doc = YAML.parse(readFileSync(".github/workflows/native-accounts-browser.yml", "utf8"));
const patterns = (doc.on ?? doc.true).pull_request.paths.map((p) => globToRegExp(p));
const holders = [...new Set(plan.map((e) => `apps/web/${e.path ?? e.append}`))];
let missing = 0;
for (const file of holders) {
  const ok = patterns.some((re) => re.test(file));
  if (!ok) missing += 1;
  console.log(`${ok ? "covered" : "MISSING"} ${file}`);
}
console.log(missing === 0 ? `all ${holders.length} hub-code modules trigger the suite` : `${missing} missing`);
process.exit(missing === 0 ? 0 : 1);
