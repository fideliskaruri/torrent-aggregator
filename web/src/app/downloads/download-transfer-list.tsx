import { useCallback, useRef } from "react";
import { HardDriveDownload } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { TfEmptyState } from "@/components/tf/empty-state";
import type { OpenDownloadMode } from "@/lib/open-download";
import { DownloadGroupRow } from "./download-group-row";
import { DownloadFilmRow } from "./download-film-row";
import { WantedOnlyRow } from "./wanted-only-row";
import type { ClientTorrent, TorrentRowAction } from "./types";
import type { WantedGroup } from "./wanted-groups";
import type { useDownloadsPage } from "./use-downloads-page";

type Model = ReturnType<typeof useDownloadsPage>;

const EMPTY_WANTED: readonly WantedGroup[] = [];

export function DownloadTransferList({ page }: { page: Model }) {
  // Ref-backed callbacks stay referentially stable across 1Hz SSE progress ticks
  // so memoized unchanged/completed rows skip re-rendering completely.
  const pageRef = useRef(page);
  pageRef.current = page;

  const handleAction = useCallback((act: TorrentRowAction, torrent: ClientTorrent) => {
    void pageRef.current.action(act, torrent);
  }, []);
  const handleActionMany = useCallback((act: "pause" | "resume", rows: ClientTorrent[]) => {
    void pageRef.current.actionMany(act, rows);
  }, []);
  const handleOpenFolder = useCallback((torrent: ClientTorrent) => {
    void pageRef.current.openDownloadFolder(torrent);
  }, []);
  const handleOpenFile = useCallback((torrent: ClientTorrent, mode: OpenDownloadMode) => {
    void pageRef.current.openFinishedFile(torrent, mode);
  }, []);
  const handleCopyPath = useCallback((torrent: ClientTorrent) => {
    pageRef.current.copyFolderPath(torrent);
  }, []);
  const handleCopyMagnet = useCallback((torrent: ClientTorrent) => {
    void pageRef.current.copyMagnet(torrent);
  }, []);
  const handleToggleSelect = useCallback((transferId: string, additive: boolean) => {
    pageRef.current.toggleSelect(transferId, additive);
  }, []);
  const handleToggleGroupSelect = useCallback((transferIds: string[]) => {
    pageRef.current.toggleGroupSelect(transferIds);
  }, []);
  const handleToggleGroupExpanded = useCallback((key: string) => {
    pageRef.current.toggleGroupExpanded(key);
  }, []);
  const handleDeleteRequest = useCallback((torrents: ClientTorrent[]) => {
    pageRef.current.openDeleteDialog(torrents);
  }, []);

  const hasRows = page.sortedGroups.length > 0 || page.wantedOnly.length > 0;
  const hasNoDownloadsOrWanted = page.downloadable.length === 0 && page.wantedGroups.length === 0;
  return (
    <>
      {hasNoDownloadsOrWanted && (page.authoritative || !page.loading) ? (
        <div className="space-y-4">
          <TfEmptyState icon={HardDriveDownload} title="No downloads yet"
            description="Find a title and choose Download to see it here."
            actionLabel="Open search" actionHref="/" />
        </div>
      ) : (
        <>
          {page.torrents.length > 0 && page.torrents.every(
            (torrent) => torrent.progress < 0.01 && (torrent.status === "waiting" || torrent.status === "queued"),
          ) ? (
            <p className="mb-2 px-1 text-[12px] text-subtle-foreground">
              These downloads have not started yet. Give them a minute to find available copies; if they stay at 0%, try another version with more sources.
            </p>
          ) : null}
          <div className="border-t border-white/[0.07]" data-client-table>
            <div className="hidden items-center gap-3 border-b border-white/[0.07] px-2.5 py-2.5 text-[12px] text-muted-foreground sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-3">
              {page.filtered.length > 0 ? (
                <Checkbox checked={page.allVisibleSelected ? true : page.someVisibleSelected ? "indeterminate" : false} onCheckedChange={page.toggleSelectAll}
                  aria-label="Select all" data-select-all />
              ) : <span aria-hidden className="size-4" />}
              <span>Title</span>
              <span className="pr-1 text-right">Actions</span>
            </div>
            <div className="divide-y divide-white/[0.07]">
              {page.sortedGroups.map((group) => group.kind === "series" ? (
                <DownloadGroupRow key={group.key} group={group}
                  expanded={page.expandedGroups.has(group.key)}
                  selected={page.selected} pendingActions={page.pendingActions}
                  highlightedTransferId={page.linkedTransferId}
                  openingHash={page.openingHash}
                  onToggleExpand={handleToggleGroupExpanded}
                  onToggleGroupSelect={handleToggleGroupSelect}
                  onToggleSelect={handleToggleSelect}
                  onAction={handleAction}
                  onActionMany={handleActionMany}
                  onOpenFolder={handleOpenFolder}
                  onOpenFile={handleOpenFile}
                  onCopyPath={handleCopyPath}
                  onCopyMagnet={handleCopyMagnet}
                  onDeleteRequest={handleDeleteRequest}
                  wantedGroups={page.wantedByWorkKey.get(group.key) ?? EMPTY_WANTED} wantedState={page.wanted} />
              ) : (
                <DownloadFilmRow key={group.torrent.transferId} torrent={group.torrent}
                  pendingAction={page.pendingActions[group.torrent.transferId]}
                  isSelected={page.selected.has(group.torrent.transferId)}
                  highlighted={group.torrent.transferId === page.linkedTransferId}
                  openingHash={page.openingHash} onToggleSelect={handleToggleSelect}
                  onAction={handleAction}
                  onOpenFolder={handleOpenFolder}
                  onOpenFile={handleOpenFile}
                  onCopyPath={handleCopyPath} onCopyMagnet={handleCopyMagnet}
                  onDeleteRequest={handleDeleteRequest}
                  wantedGroups={page.wantedByWorkKey.get(group.torrent.groupKey) ?? EMPTY_WANTED}
                  wantedState={page.wanted} />
              ))}
              {page.wantedOnly.map((title) => (
                <WantedOnlyRow key={title.workKey} title={title} wanted={page.wanted} />
              ))}
            </div>
            {!hasRows && (page.downloadable.length > 0 || page.wantedGroups.length > 0) ? (
              <p className="px-4 py-8 text-center text-[13px] text-subtle-foreground">No torrents match this filter.</p>
            ) : null}
          </div>
        </>
      )}
    </>
  );
}
