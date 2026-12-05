import { AlertTriangle, Clock, Search, SearchX } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TfEmptyState } from "@/components/tf/empty-state";
import { TfErrorState } from "@/components/tf/error-state";
import { TitleResultsList } from "./title-results-list";
import { placeholderFor, type SearchDisplay } from "./search-overlay-state";
import type { TitleSearchState } from "./use-title-search";

export function SearchOverlayResults({
  search,
  display,
}: {
  search: TitleSearchState;
  display: SearchDisplay;
}) {
  const showRecent =
    (display.state === "prompt" || display.state === "typing") &&
    search.recentSearches.length > 0;

  return (
    <>
      {search.notice && display.state === "results" ? (
        <Alert
          role="status"
          aria-live="polite"
          className="mb-3 bg-muted"
          data-partial-notice
        >
          <AlertTriangle className="text-brand" aria-hidden />
          <AlertDescription className="text-[12px] text-muted-foreground">
            {search.notice}
          </AlertDescription>
        </Alert>
      ) : null}
      {display.state === "error" ? (
        <div data-search-error>
          <TfErrorState
            title="Search did not finish"
            message={display.message}
            onRetry={() => search.runSearch(search.query, search.scopeId)}
            retrying={search.loading}
            className="border-0 bg-transparent px-4 py-12"
          />
        </div>
      ) : null}
      {display.state === "empty" ? (
        <div data-results-empty>
          <TfEmptyState
            icon={SearchX}
            title={`Nothing in ${display.scope.label} matched "${display.query}"`}
            description="Try another spelling, or a different category above."
            className="border-0 bg-transparent px-4 py-12"
          />
        </div>
      ) : null}
      {display.state === "prompt" || display.state === "typing" ? (
        <div className="space-y-4">
          {showRecent ? (
            <section aria-label="Recent searches" data-recent-searches className="space-y-2 px-1 pt-1">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-xs font-medium text-subtle-foreground">
                  <Clock className="size-3.5" aria-hidden />
                  Recent searches
                </h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={search.clearRecent}
                  className="h-7 px-2 text-xs text-subtle-foreground hover:text-foreground"
                >
                  Clear
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {search.recentSearches.map((term) => (
                  <Button
                    key={term}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => search.selectRecentSearch(term)}
                    className="h-8 rounded-full px-3 text-xs font-normal"
                  >
                    {term}
                  </Button>
                ))}
              </div>
            </section>
          ) : null}
          <TfEmptyState
            icon={Search}
            title={display.scope.blurb}
            description={`Try "${placeholderFor(search.scopeId).split(",")[0].trim()}"`}
            className="border-0 bg-transparent px-4 py-10"
          />
        </div>
      ) : null}
      {display.state === "loading" ? (
        <TitleResultsList titles={[]} loading query={search.query} skeletonCount={4} />
      ) : null}
      {display.state === "results" ? (
        <TitleResultsList
          titles={search.titles}
          loading={search.loading}
          query={search.query}
          skeletonCount={4}
        />
      ) : null}
    </>
  );
}
