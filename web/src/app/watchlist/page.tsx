import { Navigate, useLocation } from "react-router";
import { useSessionInfo } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { PageQueryBoundary } from "@/components/tf/page-query-boundary";
import { TfPageHeader } from "@/components/tf/page-header";
import { RecommendationRailSection } from "@/components/tf/recommendation-rail";
import { useCapabilities } from "@/lib/capabilities";
import { libraryPageSummary } from "@/components/library/library-state";
import { useWatchlist } from "./use-watchlist";
import { WatchlistList } from "./watchlist-list";
import { LibrarySkeleton } from "./watchlist-skeleton";
import { WatchlistAutomation } from "./watchlist-automation";
import { ButtonBody } from "@/components/title/button-body";

export default function WatchlistPage() {
  const session = useSessionInfo();
  const capabilities = useCapabilities();
  const location = useLocation();
  if (!session.known) return <LibrarySkeleton visible />;
  const canonical = capabilities.canManage ? "/watchlist" : "/library";
  if (location.pathname !== canonical) return <Navigate to={`${canonical}${location.search}${location.hash}`} replace />;
  return <CollectionContent />;
}

function CollectionContent() {
  const capabilities = useCapabilities();
  const readOnly = !capabilities.canManage;
  const watchlist = useWatchlist(capabilities.ownerSession, readOnly);

  return (
    <PageQueryBoundary
      query={watchlist.query}
      skeleton={(visible) => <LibrarySkeleton visible={visible} />}
      errorTitle={readOnly ? "Could not load the library" : "Could not load your watchlist"}
      frame={(node) => <div className="container-app py-6 sm:py-8">{node}</div>}
    >
      {() => (
        <div className="container-app min-w-0 space-y-6 py-6 sm:py-8" data-library-page={readOnly ? "read-only" : "manage"}>
          <TfPageHeader
            title={readOnly ? "Library" : "Watchlist"}
            description={libraryPageSummary(watchlist.items)}
            actions={<div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" className="relative min-h-11"
                aria-busy={watchlist.query.fetching} aria-disabled={watchlist.query.fetching}
                data-watchlist-refresh onClick={() => { if (!watchlist.query.fetching) watchlist.refresh(); }}>
                <ButtonBody pending={watchlist.query.fetching} icon={null}>Refresh</ButtonBody>
              </Button>
            </div>}
          />
          {!readOnly ? <WatchlistAutomation count={watchlist.items.length} /> : null}
          <WatchlistList
            items={watchlist.items}
            readOnly={readOnly}
            onUpdate={watchlist.update}
            onRemove={watchlist.remove}
            onRemoveMany={watchlist.removeMany}
            onRefresh={watchlist.refresh}
          />
          {!readOnly ? <RecommendationRailSection onAdded={watchlist.refresh} refreshKey={watchlist.items.length} /> : null}
        </div>
      )}
    </PageQueryBoundary>
  );
}
