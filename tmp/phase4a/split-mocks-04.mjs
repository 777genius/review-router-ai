// Splits vi.mock factories of provider-setup-actions: profile actions moved to provider-profile-actions.
import { readFileSync, writeFileSync } from "node:fs";
const profile = new Set(["archiveProviderProfileAction", "clearWorkspaceDefaultProviderAction", "createProviderProfileAction", "updateProviderProfileAction"]);
const files = process.argv.slice(2);
for (const file of files) {
  let text = readFileSync(file, "utf8");
  const re = /vi\.mock\(\s*"([^"]*\/provider-setup-actions)",\s*\(\) => \(\{\n([\s\S]*?)\n(\s*)\}\),?\s*\);\n/u;
  const m = re.exec(text);
  if (!m) throw new Error(`no mock in ${file}`);
  const [whole, spec, body] = m;
  const lines = body.split("\n");
  const keep = lines.filter((l) => !profile.has(l.trim().split(":")[0]));
  const moved = lines.filter((l) => profile.has(l.trim().split(":")[0]));
  const newSpec = spec.replace(/provider-setup-actions$/u, "provider-profile-actions");
  const rebuilt = whole.replace(body, keep.join("\n"));
  const indent = lines[0].match(/^\s*/u)[0].replace(/  $/u, "");
  const added = moved.length
    ? `vi.mock("${newSpec}", () => ({\n${moved.join("\n")}\n}));\n`
    : `vi.mock("${newSpec}", () => ({}));\n`;
  text = text.replace(whole, rebuilt + added);
  writeFileSync(file, text);
  console.log(`${file}: kept ${keep.length}, moved ${moved.length}`);
}
