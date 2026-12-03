// Verifies the root layout split (phase 2a) against a base commit:
//  - metadata, viewport and both next/font declarations stay byte-identical in app/layout.tsx;
//  - footerResourceLinks, footerLegalLinks, themeInitScript and loadHeaderProfile move
//    byte-identically (an added `export` only) into site-chrome;
//  - the header and footer JSX of RootLayout and the headerProfileMenuProps statement
//    reappear in SiteHeader / SiteFooter unchanged up to indentation;
//  - the new RootLayout equals the old one with the header element replaced by
//    <SiteHeader profile={profile} />, the DashboardAwareFooter block by <SiteFooter />
//    and the headerProfileMenuProps statement removed (up to whitespace).
// usage: node tmp/phase2a/verify-layout.mjs <base>
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const REPO = path.resolve(new URL("../..", import.meta.url).pathname);
const require = createRequire(path.join(REPO, "package.json"));
const { parseSync } = require("oxc-parser");
const base = process.argv[2] ?? "HEAD";
const show = (p) => execFileSync("git", ["show", `${base}:${p}`], { cwd: REPO, encoding: "utf8" });
const read = (p) => readFileSync(path.join(REPO, p), "utf8");
const chrome = "apps/web/src/features/site-chrome";
let failures = 0;
const check = (ok, message) => { console.log(`${ok ? "ok  " : "FAIL"} ${message}`); if (!ok) failures += 1; };

function statements(file, source) {
  const r = parseSync(path.basename(file), source, { lang: "tsx", sourceType: "module" });
  if (r.errors.length) throw new Error(`${file}: ${r.errors[0].message}`);
  let prev = 0;
  const out = new Map();
  for (const node of r.program.body) {
    const chunk = source.slice(prev, node.end).trim();
    prev = node.end;
    if (node.type === "ImportDeclaration") continue;
    const decl = node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration" ? node.declaration : node;
    const name = decl?.id?.name ?? decl?.declarations?.map((d) => d.id.name).join(",");
    out.set(name, chunk);
  }
  return out;
}
const squash = (s) => s.replace(/\s+/g, "");
const old = read("tmp/phase2a/layout.orig.tsx") === show("apps/web/app/layout.tsx") ? show("apps/web/app/layout.tsx") : (() => { throw new Error("layout.orig.tsx differs from base"); })();
const before = statements("layout.tsx", old);
const after = statements("layout.tsx", read("apps/web/app/layout.tsx"));
for (const name of ["metadata", "viewport", "spaceGrotesk", "jetBrainsMono"]) check(before.get(name) === after.get(name), `layout keeps ${name} byte-identical`);
check([...after.keys()].sort().join() === ["RootLayout", "jetBrainsMono", "metadata", "spaceGrotesk", "viewport"].join(), `layout declares only ${[...after.keys()].join(", ")}`);
const footer = statements("site-footer.tsx", read(`${chrome}/interface/components/site-footer.tsx`));
const header = statements("site-header.tsx", read(`${chrome}/interface/components/site-header.tsx`));
const script = statements("theme-init-script.ts", read(`${chrome}/application/theme-init-script.ts`));
const loader = statements("header-profile.ts", read(`${chrome}/adapters/server/header-profile.ts`));
check(footer.get("footerResourceLinks") === before.get("footerResourceLinks"), "footerResourceLinks byte-identical in site-footer.tsx");
check(footer.get("footerLegalLinks") === before.get("footerLegalLinks"), "footerLegalLinks byte-identical in site-footer.tsx");
check(script.get("themeInitScript") === `export ${before.get("themeInitScript")}`, "themeInitScript byte-identical (+export) in theme-init-script.ts");
check(loader.get("loadHeaderProfile") === `export ${before.get("loadHeaderProfile")}`, "loadHeaderProfile byte-identical (+export) in header-profile.ts");
check(footer.size === 3 && header.size === 2 && script.size === 1 && loader.size === 1, "new files declare nothing else (SiteFooter, SiteHeader + its props type)");

const oldLayout = before.get("RootLayout");
const take = (text, start, end) => { const i = text.indexOf(start); const j = text.indexOf(end, i) + end.length; return text.slice(i, j); };
const oldHeader = take(oldLayout, "<header\n", "</header>");
const oldFooter = take(oldLayout, "<DashboardAwareFooter>", "</DashboardAwareFooter>");
const oldMenuProps = take(oldLayout, "const headerProfileMenuProps", "satisfies ComponentProps<typeof HeaderProfileMenu>;");
const siteHeader = header.get("SiteHeader");
const siteFooter = footer.get("SiteFooter");
check(squash(take(siteHeader, "<header\n", "</header>")) === squash(oldHeader), "SiteHeader renders the old <header> element unchanged (up to indentation)");
check(squash(take(siteHeader, "const headerProfileMenuProps", "satisfies ComponentProps<typeof HeaderProfileMenu>;")) === squash(oldMenuProps), "SiteHeader computes headerProfileMenuProps as before");
check(squash(take(siteFooter, "<DashboardAwareFooter>", "</DashboardAwareFooter>")) === squash(oldFooter), "SiteFooter renders the old DashboardAwareFooter block unchanged (up to indentation)");
const expected = oldLayout.replace(oldHeader, "<SiteHeader profile={profile} />").replace(oldFooter, "<SiteFooter />").replace(oldMenuProps, "");
check(squash(after.get("RootLayout")) === squash(expected), "RootLayout = old RootLayout with header/footer replaced by SiteHeader/SiteFooter");
console.log(failures ? `${failures} failure(s)` : "layout split verified");
process.exit(failures ? 1 : 0);
