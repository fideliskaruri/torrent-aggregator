import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { DataList } from "@/components/tf/data-list";
import { BulkBar } from "@/components/tf/bulk-bar";
import { useSelection } from "@/components/tf/use-selection";
import { TfEmptyState } from "@/components/tf/empty-state";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { WatchlistItem } from "@/lib/api/watchlist-types";
import { SEARCH_HREF } from "@/lib/navigation";
import { openSearchOverlay } from "@/components/search/search-overlay-event";
import {
  itemMatchesLibraryStatus,
  libraryStatusCounts,
  LIBRARY_STATUSES,
  LIBRARY_STATUS_LABELS,
  sortLibraryItems,
  type LibraryStatus,
} from "@/components/library/library-state";
import { normalizeMediaType } from "@/lib/metadata/media-type";
import { GRID } from "@/components/browse/rail-layout";
import { cn } from "@/lib/utils";
import { WatchlistItemCard } from "./watchlist-item-card";
import { toast } from "@/lib/toast";
import { ConfirmDialog } from "@/components/tf/confirm-dialog";
import type { SavedRemovalResult, WatchlistPatch, WatchlistUpdateOptions } from "./use-watchlist";

const KEY = (item: WatchlistItem) => item.id;
const TYPE_OPTIONS = [
  { value: "all", label: "All" },
  { value: "movie", label: "Movies" },
  { value: "tv", label: "Series" },
  { value: "anime", label: "Anime" },
] as const;

export function WatchlistList({
  items,
  readOnly,
  onUpdate,
  onRemove,
  onRemoveMany,
  onRefresh,
}: {
  items: WatchlistItem[];
  readOnly: boolean;
  onUpdate: (body: WatchlistPatch, options?: WatchlistUpdateOptions) => Promise<WatchlistItem | null>;
  onRemove: (id: string, savedRevision?: string) => Promise<void>;
  onRemoveMany: (ids: string[], savedRevisions?: Readonly<Record<string, string>>) => Promise<SavedRemovalResult>;
  onRefresh: () => void;
}) {
  const [status, setStatus] = useState<LibraryStatus>("all");
  const [mediaType, setMediaType] = useState("all");
  const [query, setQuery] = useState("");
  const [selectMode, setSelectMode] = useState(false);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [removing, setRemoving] = useState(false);
  const removingRef = useRef(false);
  const bulkTarget = useRef<{ ids: string[]; revisions: Record<string, string> }>({ ids: [], revisions: {} });
  const [failures, setFailures] = useState<SavedRemovalResult["failed"]>([]);
  const roleScope = useRef({ readOnly });
  if (roleScope.current.readOnly !== readOnly) roleScope.current = { readOnly };
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { setFailures([]); setConfirmBulk(false); setSelectMode(false); }, [readOnly]);
  const baseItems = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return items.filter((item) => (!needle || item.title.toLocaleLowerCase().includes(needle)) &&
      (mediaType === "all" || normalizeMediaType(item.mediaType) === mediaType));
  }, [items, mediaType, query]);
  const counts = libraryStatusCounts(baseItems);
  const activeStatus = status;
  const visibleStatuses = LIBRARY_STATUSES.filter(
    (value) => value === "all" || value === activeStatus || counts[value] > 0,
  );
  const selectedItems = useMemo(
    () => sortLibraryItems(baseItems.filter((item) => itemMatchesLibraryStatus(item, activeStatus))),
    [baseItems, activeStatus],
  );
  const filtered = selectedItems;
  const selection = useSelection(filtered, KEY);
  const rootRef = useRef<HTMLDivElement>(null);
  const filterKey = `${activeStatus}|${mediaType}|${query}`;
  const lastFilterKey = useRef(filterKey);
  useEffect(() => {
    if (lastFilterKey.current === filterKey) return;
    lastFilterKey.current = filterKey;
    const root = rootRef.current;
    if (!root) return;
    const headerHeight = document.querySelector(".app-header")?.getBoundingClientRect().height ?? 0;
    const top = root.getBoundingClientRect().top;
    if (top < headerHeight) window.scrollTo({ top: window.scrollY + top - headerHeight });
  }, [filterKey]);
  const clearFilters = () => {
    setQuery("");
    setMediaType("all");
    setStatus("all");
  };
  const prepareBulk = (ids: string[]) => {
    if (removingRef.current) return;
    const target = items.filter((item) => ids.includes(item.id));
    bulkTarget.current = { ids: target.map((item) => item.id), revisions: Object.fromEntries(
      target.filter((item) => item.savedRevision).map((item) => [item.id, item.savedRevision!]),
    ) };
    if (target.length) setConfirmBulk(true);
  };
  const bulkRemove = async () => {
    if (removingRef.current) return;
    const target = bulkTarget.current;
    const capturedScope = roleScope.current;
    removingRef.current = true;
    setRemoving(true);
    try {
      const result = await onRemoveMany(target.ids, target.revisions);
      if (!alive.current || roleScope.current !== capturedScope) return;
      setFailures(result.failed);
      setConfirmBulk(false);
      if (result.removedIds.length) toast.success(`${result.removedIds.length} ${result.removedIds.length === 1 ? "title removed" : "titles removed"} from Watchlist`);
      // Successful rows disappear from authoritative local data; selection then
      // prunes only those IDs. Failed rows stay selected for a precise retry.
    } catch (error) {
      if (!alive.current || roleScope.current !== capturedScope) return;
      setFailures(target.ids.map((id) => ({ id, message: error instanceof Error ? error.message : "Could not remove this title. Try again." })));
      setConfirmBulk(false);
    } finally {
      removingRef.current = false;
      if (alive.current) setRemoving(false);
    }
  };
  const emptyTitle =
    activeStatus === "all"
      ? "Your Watchlist is empty"
      : activeStatus === "downloaded"
        ? "No saved titles on this device"
        : `Nothing ${LIBRARY_STATUS_LABELS[activeStatus].toLocaleLowerCase()} yet`;
  const empty = (
    <TfEmptyState
      icon={Search}
      title={readOnly && activeStatus === "all" ? "Nothing in the library yet" : emptyTitle}
      description={readOnly ? "Browse or search for something available in the library." : "Search for a show or film, then add it from its title page."}
      actionLabel={readOnly ? "Go to Browse" : "Search"}
      actionHref={readOnly ? "/" : SEARCH_HREF}
      onAction={readOnly ? undefined : (event) => {
        event.preventDefault();
        openSearchOverlay();
      }}
    />
  );
  const noResults = Boolean(
    items.length &&
      !filtered.length &&
      (query.trim() || mediaType !== "all" || activeStatus !== "all" || selectedItems.length),
  );

  return (
    <Tabs ref={rootRef} value={mediaType} onValueChange={setMediaType} className="min-w-0 gap-4" data-library-list>
      <div className="flex min-w-0 flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between" data-library-filter-bar>
        <div className="flex min-w-0 items-center justify-between gap-3">
          <TabsList variant="line" className="h-11! min-w-0 gap-0 p-0" aria-label="Media type">
            {TYPE_OPTIONS.map((option) => <TabsTrigger key={option.value} value={option.value}
              className="min-h-11 shrink-0 px-3 text-[13px] data-[state=active]:text-foreground data-[state=active]:after:bg-brand data-[state=active]:after:opacity-100"
              data-library-type={option.value}>{option.label}</TabsTrigger>)}
          </TabsList>
          {!readOnly ? <div className="flex w-28 shrink-0 items-center justify-end">
            {selectMode ? <label className="flex size-11 cursor-pointer items-center justify-center" title="Select all visible titles">
              <Checkbox aria-label="Select all items"
                checked={selection.allSelected ? true : selection.someSelected ? "indeterminate" : false}
                onCheckedChange={() => selection.toggleAll()} />
            </label> : null}
            <Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-16 shrink-0"
              aria-pressed={selectMode} onClick={() => { selection.clear(); setSelectMode(value => !value); }}>
              {selectMode ? "Done" : "Select"}
            </Button>
          </div> : null}
        </div>
        <div className="flex min-w-0 items-center gap-2 md:justify-end">
          <Input
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            className="h-11 min-w-0 flex-1 md:w-56 md:flex-initial"
            placeholder={readOnly ? "Search library" : "Find saved titles"}
            aria-label="Search titles"
            type="search"
          />
          <Select value={activeStatus} onValueChange={value => setStatus(value as LibraryStatus)}>
            <SelectTrigger className="min-h-11 w-auto shrink-0" aria-label="Filter saved titles by status" data-library-status-filter>
              <SelectValue>{activeStatus === "all" ? readOnly ? "All titles" : "All saved" : LIBRARY_STATUS_LABELS[activeStatus]}
                <span className="ml-1.5 tabular-nums text-muted-foreground">{counts[activeStatus]}</span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              {visibleStatuses.map(value => <SelectItem key={value} value={value} className="min-h-11" data-library-status-option={value}>
                {value === "all" ? readOnly ? "All titles" : "All saved" : LIBRARY_STATUS_LABELS[value]}
                <span className="ml-auto tabular-nums text-muted-foreground">{counts[value]}</span>
              </SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      <TabsContent value={mediaType} className="min-w-0 space-y-4">
      <DataList
        items={filtered}
        getKey={KEY}
        selection={readOnly || !selectMode ? undefined : selection}
        selectionLayout="overlay"
        selectionHeader={false}
        noResults={noResults}
        onClearFilters={clearFilters}
        empty={empty}
        className={cn(GRID, "space-y-0")}
        renderRow={(item) => (
          <WatchlistItemCard
            item={item}
            readOnly={readOnly}
            onUpdate={onUpdate}
            onRemove={onRemove}
            onRefresh={onRefresh}
            selecting={selectMode}
          />
        )}
      />
      {!readOnly && failures.length ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" role="status" data-saved-removal-failures>
          <span className="text-destructive">{failures.length} {failures.length === 1 ? "title wasn’t removed" : "titles weren’t removed"}.</span>
          <span className="text-muted-foreground">{failures[0].message}</span>
          <Button type="button" variant="ghost" size="sm" disabled={removing}
            onClick={() => prepareBulk(failures.map((failure) => failure.id))}>Retry failed</Button>
        </div>
      ) : null}
      {!readOnly && selectMode ? (
        <BulkBar
          count={selection.selected.length}
          onClear={selection.clear}
          actions={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={removing}
              onClick={() => prepareBulk(selection.selected.map((item) => item.id))}
            >
              Remove selected
            </Button>
          }
        />
      ) : null}
      <ConfirmDialog open={confirmBulk} onOpenChange={setConfirmBulk}
        title={`Remove ${bulkTarget.current.ids.length} ${bulkTarget.current.ids.length === 1 ? "title" : "titles"} from Watchlist?`}
        description="Your files and accepted downloads are kept. Auto-download stays unchanged."
        confirmLabel="Remove selected" busy={removing} onConfirm={() => void bulkRemove()}
        contentData={{ "data-saved-bulk-confirm": true }} />
      </TabsContent>
    </Tabs>
  );
}
