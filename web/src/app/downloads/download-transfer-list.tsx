import { HardDriveDownload } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { DownloadRecovery } from "@/components/settings/download-recovery";
import { TfEmptyState } from "@/components/tf/empty-state";
import { DownloadGroupRow } from "./download-group-row";
import { DownloadFilmRow } from "./download-film-row";
import { WantedOnlyRow } from "./wanted-only-row";
import type { useDownloadsPage } from "./use-downloads-page";

type Model = ReturnType<typeof useDownloadsPage>;

export function DownloadTransferList({ page }: { page: Model }) {
  const hasRows = page.sortedGroups.length > 0 || page.wantedOnly.length > 0;
  const hasNoDownloadsOrWanted = page.downloadable.length === 0 && page.wantedGroups.length === 0;
  return (
    <>
      {hasNoDownloadsOrWanted && (page.authoritative || !page.loading) ? (
        <div className="space-y-4">
          <TfEmptyState icon={HardDriveDownload} title="No downloads yet"
            description="Find a title and choose Download to see it here."
            actionLabel="Open search" actionHref="/" />
          <DownloadRecovery mode="empty" onImported={() => void page.load()} />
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
          <div className="surface overflow-hidden" data-client-table>
            <div className="hidden items-center gap-3 border-b border-border px-3 py-2 text-[12px] font-medium uppercase tracking-wide text-subtle-foreground sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto]">
              {page.filtered.length > 0 ? (
                <Checkbox checked={page.allVisibleSelected ? true : page.someVisibleSelected ? "indeterminate" : false} onCheckedChange={page.toggleSelectAll}
                  aria-label="Select all" data-select-all />
              ) : <span aria-hidden className="size-4" />}
              <span>Name</span>
              <span className="pr-1 text-right">Actions</span>
            </div>
            <div className="divide-y divide-border">
              {page.sortedGroups.map((group) => group.kind === "series" ? (
                <DownloadGroupRow key={group.key} group={group}
                  expanded={page.expandedGroups.has(group.key)}
                  selected={page.selected} pendingActions={page.pendingActions}
                  highlightedTransferId={page.linkedTransferId}
                  openingHash={page.openingHash}
                  onToggleExpand={page.toggleGroupExpanded}
                  onToggleGroupSelect={page.toggleGroupSelect}
                  onToggleSelect={page.toggleSelect}
                  onAction={(act, torrent) => void page.action(act, torrent)}
                  onActionMany={(act, rows) => void page.actionMany(act, rows)}
                  onOpenFolder={(torrent) => void page.openDownloadFolder(torrent)}
                  onOpenFile={(torrent, mode) => void page.openFinishedFile(torrent, mode)}
                  onCopyPath={page.copyFolderPath}
                  onCopyMagnet={(torrent) => void page.copyMagnet(torrent)}
                  onDeleteRequest={page.openDeleteDialog}
                  wantedGroups={page.wantedByWorkKey.get(group.key) ?? []} wantedState={page.wanted} />
              ) : (
                <DownloadFilmRow key={group.torrent.transferId} torrent={group.torrent}
                  pendingAction={page.pendingActions[group.torrent.transferId]}
                  isSelected={page.selected.has(group.torrent.transferId)}
                  highlighted={group.torrent.transferId === page.linkedTransferId}
                  openingHash={page.openingHash} onToggleSelect={page.toggleSelect}
                  onAction={(act, torrent) => void page.action(act, torrent)}
                  onOpenFolder={(torrent) => void page.openDownloadFolder(torrent)}
                  onOpenFile={(torrent, mode) => void page.openFinishedFile(torrent, mode)}
                  onCopyPath={page.copyFolderPath} onCopyMagnet={(torrent) => void page.copyMagnet(torrent)}
                  onDeleteRequest={page.openDeleteDialog}
                  wantedGroups={page.wantedByWorkKey.get(group.torrent.groupKey) ?? []}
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
