const f = "apps/web/src/features/memory";
export default {
  source: `${f}/interface/components/memory-knowledge-screen.tsx`,
  moves: [
    { target: `${f}/interface/components/memory-notice.tsx`, names: ["Notice"] },
    { target: `${f}/application/memory-date-label.ts`, names: ["dateLabel"] },
  ],
};
