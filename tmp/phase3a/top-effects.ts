// Top-level statements with side effects in web production modules (not declarations, imports, exports, directives).
import { buildModel, parse, readSrc } from "./model.ts";
const m = buildModel();
let n = 0;
for (const [p, f] of m.graph.files) {
  if (f.test || !/\.[cm]?[jt]sx?$/u.test(p) || p.endsWith(".d.ts")) continue;
  const prog: any = parse(p, readSrc(p));
  for (const st of prog.body) {
    if (st.type === "ExpressionStatement" && st.directive) continue;
    if (/^(Import|Export|TS|Function|Class|Variable)/u.test(st.type) || st.type === "EmptyStatement") continue;
    n++;
    console.log(`${p}:${st.type} ${readSrc(p).slice(st.start, st.start + 90).replace(/\n/gu, " ")}`);
  }
}
console.log("top-level side-effect statements:", n);
