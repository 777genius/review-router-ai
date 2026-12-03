const f = "apps/web/src/features/memory";
export default {
  source: `${f}/interface/components/memory-knowledge-screen.tsx`,
  moves: [
    { target: `${f}/interface/components/memory-change-dialog.tsx`, names: ["Dialog", "Draft", "inputClass", "MemoryChangeDialog"], directive: "use client" },
  ],
};
