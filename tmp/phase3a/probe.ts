import { parseSync } from "oxc-parser";
const src = `// тест — ok\nimport { a } from "./x";\n`;
const r = parseSync("a.ts", src, { sourceType: "module" });
const lit = (r.program.body[0] as any).source;
console.log(lit.start, lit.end, JSON.stringify(src.slice(lit.start, lit.end)));
