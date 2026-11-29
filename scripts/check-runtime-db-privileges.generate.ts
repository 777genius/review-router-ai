import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compilerInvocation } from "./local-checks/compiler-cli.ts";

export function generatePrivilegeVerifier(check = false): void {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const scratch = mkdtempSync(join(tmpdir(), "rr-privilege-emit-"));
  try {
    const compiler = compilerInvocation(); // Rejects any compiler other than TypeScript 7.0.2.
    const emitted = spawnSync(
      compiler.command,
      [
        ...compiler.args,
        "-p",
        join(root, "scripts/check-runtime-db-privileges.emit.tsconfig.json"),
        "--outDir",
        scratch,
      ],
      { cwd: root, encoding: "utf8" },
    );
    if (emitted.error || emitted.signal || emitted.status !== 0) {
      process.stderr.write(emitted.stdout ?? "");
      process.stderr.write(emitted.stderr ?? "");
      throw new Error("privilege_verifier_typecheck_failed");
    }
    const output =
      "// Generated from check-runtime-db-privileges.ts with TypeScript 7.0.2. Do not edit.\n" +
      readFileSync(join(scratch, "check-runtime-db-privileges.js"), "utf8");
    const target = join(root, "scripts/check-runtime-db-privileges.mjs");
    if (check) {
      if (readFileSync(target, "utf8") !== output)
        throw new Error("privilege_verifier_generated_artifact_stale");
    } else writeFileSync(target, output);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv.slice(2).some((arg) => arg !== "--check"))
    throw new Error("usage: generate [--check]");
  generatePrivilegeVerifier(process.argv.includes("--check"));
}
