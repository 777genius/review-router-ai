const f = "apps/web/src/features/provider-setup";
export default {
  source: `${f}/application/provider-setup-model.ts`,
  moves: [
    { target: `${f}/application/provider-credential-source.ts`, names: ["CredentialStepKind", "credentialStepOf", "credentialStepLabel", "sourceTitle"] },
  ],
};
