const f = "apps/web/src/features/account-gateway";
export default {
  source: `${f}/interface/components/workspace-personal-accounts.tsx`,
  moves: [
    { target: `${f}/interface/components/workspace-personal-account-menu.tsx`, names: ["DetachRequest", "DetachSelection", "AccountRowMenu", "DetachMenuItem"], directive: "use client" },
  ],
};
