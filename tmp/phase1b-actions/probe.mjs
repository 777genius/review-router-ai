// Which modules does a test file load? Appends a probe line to each module,
// runs the test, restores every module byte-for-byte (also on failure).
//   node tmp/phase1b-actions/probe.mjs <test file> <module>...
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [test, ...modules] = process.argv.slice(2);
const originals = new Map(modules.map((file) => [file, readFileSync(file)]));
// Console output of the test may be captured, so the probe writes to a file.
const marker = path.resolve("tmp/phase1b-actions/probe/reached.txt");
writeFileSync(marker, "");
let output = "";
try {
  for (const file of modules)
    writeFileSync(
      file,
      `${originals.get(file)}\nprocess.getBuiltinModule("node:fs").appendFileSync(${JSON.stringify(marker)}, "PROBE-REACHED ${path.basename(file)}\\n");\n`,
    );
  try {
    output = execFileSync("pnpm", ["exec", "vitest", "run", test], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    output = `${error.stdout ?? ""}${error.stderr ?? ""}`;
  }
} finally {
  for (const [file, content] of originals) writeFileSync(file, content);
}
for (const file of modules) {
  if (!readFileSync(file).equals(originals.get(file))) throw new Error(`${file} not restored`);
}
const reached = new Set([...readFileSync(marker, "utf8").matchAll(/PROBE-REACHED (\S+)/gu)].map((m) => m[1]));
for (const file of modules) console.log(`${reached.has(path.basename(file)) ? "REACHED  " : "unreached"} ${file}`);
console.log(output.split("\n").filter((line) => /Test Files|Tests |Error:/u.test(line)).join("\n"));
