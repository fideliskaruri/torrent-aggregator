import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { SEARCH_HREF } from "@/lib/navigation";
import {
  OPEN_SEARCH_EVENT,
  type SearchOverlayOpenDetail,
  type SearchOverlayRequest,
} from "./search-overlay-event";
import { useSearchOverlayController } from "./use-search-overlay-controller";
import { useTitleSearch } from "./use-title-search";
import { SearchOverlayControls } from "./search-overlay-controls";
import { DialogBodyLoading, LazyDialogBody } from "@/components/ui/dialog-loading";
import { SkeletonBlock } from "@/components/ui/loading";
import { searchDisplayFor, searchUrlFor } from "./search-overlay-state";
import { hasActiveModal } from "@/components/layout/context-panels";
import { Button } from "@/components/ui/button";

export { openSearchOverlay } from "./search-overlay-event";

const loadResults = () => import("./search-overlay-results").then((module) => ({ default: module.SearchOverlayResults }));

/** The final Search dialog mounts immediately; its result renderer stays lazy. */
export function SearchOverlay() {
  const [request, setRequest] = useState<SearchOverlayRequest | null>(null);
  const location = useLocation();
  const dismiss = useCallback(() => setRequest(null), []);

  useEffect(() => {
    function onOpen(event: Event) {
      if (hasActiveModal()) return;
      const detail = (event as CustomEvent<SearchOverlayOpenDetail>).detail;
      const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setRequest((current) => ({
        ...detail,
        opener: current ? current.opener : opener,
        pathname: current ? current.pathname : window.location.pathname,
      }));
    }
    window.addEventListener(OPEN_SEARCH_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SEARCH_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (request && location.pathname !== request.pathname && window.location.pathname !== SEARCH_HREF) dismiss();
  }, [dismiss, location, request]);

  if (!request) return null;
  return <SearchOverlayDialog request={request} onClose={dismiss} />;
}

export function SearchOverlayDialog({ request, onClose }: { request: SearchOverlayRequest; onClose: () => void }) {
  const search = useTitleSearch({ query: request.query, category: request.category });
  const controller = useSearchOverlayController(search, request, onClose);
  const display = searchDisplayFor({
    scopeId: search.scopeId,
    query: search.query,
    loading: search.loading,
    error: search.error,
    resultCount: search.titles.length,
  });
  const statusMessage = search.loading
    ? `Searching ${display.scope.label.toLowerCase()}`
    : search.error
      ? `Search problem: ${search.error}`
      : search.query.trim().length >= 2
        ? `${search.titles.length} ${search.titles.length === 1 ? "result" : "results"} for ${search.query.trim()}`
        : `Search ${display.scope.label.toLowerCase()}`;

  return (
    <Dialog open={controller.open} onOpenChange={(next) => { if (!next) controller.close(); }}>
      <DialogContent
        mobileFullscreen
        showCloseButton={false}
        aria-label="Search"
        data-search-overlay
        className="sm:top-[10vh] sm:h-[min(80vh,46rem)] sm:max-w-3xl sm:translate-y-0"
        onEscapeKeyDown={(event) => {
          const options = event.target instanceof Element
            ? event.target.closest("[data-search-download-options]") : null;
          if (!options) return;
          event.preventDefault();
          options.querySelector<HTMLButtonElement>("[data-search-download-cancel]")?.click();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          requestAnimationFrame(() => {
            controller.inputRef.current?.focus();
            controller.inputRef.current?.select();
          });
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const opener = controller.openerRef.current;
          if (opener?.isConnected) opener.focus();
        }}
      >
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">
          Find a film, series or anime and open its title page.
        </DialogDescription>
        <p className="sr-only" role="status" aria-live="polite">{statusMessage}</p>
        <Tabs value={search.scopeId} onValueChange={controller.onScopeChange} className="min-h-0 flex-1 gap-0">
          <SearchOverlayControls controller={controller} search={search} />
          <TabsContent
            value={search.scopeId}
            aria-label={`${display.scope.label} search results`}
            className="relative min-h-0 flex-1"
          >
            <div className="absolute inset-0">
              <ScrollArea className="h-full">
                <div
                  ref={controller.resultsRef}
                  onKeyDown={controller.onResultsKeyDown}
                  className="p-3 sm:p-4"
                  data-search-results
                >
                  <LazyDialogBody load={loadResults} bodyProps={{ search, display }} chunkRecovery={
                    <Button type="button" variant="outline" className="min-h-11" data-search-reload
                      onClick={() => window.location.assign(searchUrlFor(search.query, search.scopeId))}>
                      Reload search
                    </Button>
                  } fallback={
                    <DialogBodyLoading label="Loading search results…" className="divide-y divide-white/[0.07] border-t border-white/[0.07] p-0">
                      {Array.from({ length: 4 }, (_, index) => (
                        <div key={index} className="flex min-h-[82px] items-center gap-3.5 px-2 py-2.5">
                          <SkeletonBlock className="h-[63px] w-[42px] shrink-0 rounded-[5px]" />
                          <div className="flex-1 space-y-2">
                            <SkeletonBlock className="h-4 w-3/5" />
                            <SkeletonBlock className="h-3 w-1/4" />
                          </div>
                          <SkeletonBlock className="size-9 shrink-0 rounded-lg" />
                        </div>
                      ))}
                    </DialogBodyLoading>
                  } />
                </div>
              </ScrollArea>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
