const f = "apps/web/src/features/review-skills";
export default {
  source: `${f}/interface/components/review-skills-library.tsx`,
  moves: [
    { target: `${f}/interface/components/skill-repositories-dialog.tsx`, names: ["RepositorySkill", "RepositoryTarget", "SkillRepositoriesDialog"], directive: "use client" },
  ],
};
