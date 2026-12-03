const f = "apps/web/src/features/provider-setup";
export default {
  source: `${f}/interface/components/provider-setup-dialog.tsx`,
  moves: [
    { target: `${f}/interface/components/provider-setup-step-button.tsx`, names: ["StepButton"], directive: "use client" },
  ],
};
