const f = "apps/web/src/features/repository";
export default {
  source: `${f}/interface/components/repository-live-search.tsx`,
  moves: [
    { target: `${f}/application/repository-search-results.ts`, names: ["buildRepositorySearchHelperText", "repositoryFilterResultLabel", "selectVisibleRepositoryIds"] },
    { target: `${f}/interface/state/repository-search-url.ts`, names: ["buildRepositorySelectionUrl", "isCurrentRepositoryScope", "buildSearchUrl", "searchUrlMatchesCurrentPage"] },
  ],
};
