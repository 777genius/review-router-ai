import { Button } from "@reviewrouter/ui";
import type {
  ReviewSkillsCatalogPage,
  ReviewSkillsCatalogSelection,
} from "../../application/catalog-contracts";
import { SkillSearch } from "./review-skills-ui";

export function SkillCatalogListing({
  search,
  setSearch,
  listing,
  select,
}: {
  search: string;
  setSearch: (value: string) => void;
  listing: {
    data: { pages: readonly ReviewSkillsCatalogPage[] } | undefined;
    isPending: boolean;
    isError: boolean;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => Promise<unknown>;
    refetch: () => Promise<unknown>;
  };
  select: (input: ReviewSkillsCatalogSelection) => void;
}) {
  const rows = listing.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      <SkillSearch
        value={search}
        onChange={setSearch}
        label="Search the catalog"
        placeholder="Find skills by name"
      />
      {Array.from(search.trim()).length === 1 ? (
        <p className="text-sm text-slate-400">
          Type at least two characters to search. Popular skills are shown
          below.
        </p>
      ) : null}
      <p className="text-xs text-slate-400">
        Catalog from Universal Agent Plugins. Check a skill before adding
        it.
      </p>
      {listing.isPending ? <p role="status">Loading skills…</p> : null}
      {listing.data?.pages[0]?.stale ? (
        <p className="text-sm text-amber-100">
          The catalog could not be refreshed. These results may be out of
          date.
        </p>
      ) : null}
      {!listing.isPending && !listing.isError && rows.length === 0 ? (
        <p role="status">No matching skills. Try another search.</p>
      ) : null}
      <ul
        className="divide-y divide-cyan-200/15"
        aria-label="Catalog skills"
      >
        {rows.map((item) => (
          <li
            key={item.id}
            className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
          >
            <div className="min-w-0 flex-1 basis-48">
              <p className="break-words font-semibold text-cyan-50">
                {item.title}
              </p>
              <p className="break-words text-sm text-slate-400">
                {item.repository ?? "Source unavailable"}
              </p>
              {!item.available ? (
                <p className="mt-1 text-xs text-slate-400">
                  Only skills stored on GitHub can be added here.{" "}
                  <a
                    href={item.providerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-cyan-200 underline"
                  >
                    View on skills.sh
                  </a>
                </p>
              ) : null}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!item.available || !item.repository}
              aria-label={`Preview ${item.title}`}
              onClick={() => {
                if (item.repository)
                  select({
                    repository: item.repository,
                    ...(item.skillNameHint
                      ? { skillNameHint: item.skillNameHint }
                      : {}),
                  });
              }}
            >
              Preview
            </Button>
          </li>
        ))}
      </ul>
      {listing.data?.pages[0]?.limited ? (
        <p className="text-xs text-slate-400">
          Showing a selection of matches. Refine your search to find more.
        </p>
      ) : null}
      {listing.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          disabled={listing.isFetchingNextPage}
          onClick={() => {
            void listing.fetchNextPage();
          }}
        >
          {listing.isFetchingNextPage ? "Loading…" : "Load more skills"}
        </Button>
      ) : null}
      {listing.isError ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            void listing.refetch();
          }}
        >
          Try again
        </Button>
      ) : null}
    </>
  );
}
