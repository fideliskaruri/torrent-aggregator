import { memo, useId } from "react";
import { ChevronRight } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { OpenDownloadMode } from "@/lib/open-download";
import { DownloadActionPending } from "./download-action-pending";
import { DownloadGroupExpanded } from "./download-group-expanded";
import { DownloadGroupSummary } from "./download-group-summary";
import { downloadTitleHref } from "./download-links";
import type { SeriesGroup } from "./grouping";
import { rollupChip } from "./release-display";
import { groupMenuItems } from "./row-menu";
import type { ClientTorrent, TorrentRowAction } from "./types";
import type { WantedGroup } from "./wanted-groups";
import { WantedMenuActions } from "./wanted-menu-actions";
import type { useDownloads } from "./use-downloads";

type WantedState = ReturnType<typeof useDownloads>["wanted"];

export interface DownloadGroupRowProps {
  group: SeriesGroup<ClientTorrent>;
  expanded: boolean;
  pendingActions: Record<string, string>;
  selected: Set<string>;
  highlightedTransferId?: string | null;
  openingHash: string | null;
  onToggleExpand: (key: string) => void;
  onToggleGroupSelect: (transferIds: string[]) => void;
  onToggleSelect: (transferId: string, additive: boolean) => void;
  onAction: (act: TorrentRowAction, torrent: ClientTorrent) => void;
  onActionMany: (act: "pause" | "resume", transfers: ClientTorrent[]) => void;
  onOpenFolder: (torrent: ClientTorrent) => void;
  onOpenFile: (torrent: ClientTorrent, mode: OpenDownloadMode) => void;
  onCopyPath: (torrent: ClientTorrent) => void;
  onCopyMagnet: (torrent: ClientTorrent) => void;
  onDeleteRequest: (torrents: ClientTorrent[]) => void;
  wantedGroups: readonly WantedGroup[];
  wantedState: WantedState;
}

function sameGroupRowProps(prev: DownloadGroupRowProps, next: DownloadGroupRowProps): boolean {
  if (
    prev.expanded !== next.expanded ||
    prev.openingHash !== next.openingHash ||
    prev.wantedGroups !== next.wantedGroups ||
    prev.wantedState !== next.wantedState ||
    prev.onToggleExpand !== next.onToggleExpand ||
    prev.onToggleGroupSelect !== next.onToggleGroupSelect ||
    prev.onToggleSelect !== next.onToggleSelect ||
    prev.onAction !== next.onAction ||
    prev.onActionMany !== next.onActionMany ||
    prev.onOpenFolder !== next.onOpenFolder ||
    prev.onOpenFile !== next.onOpenFile ||
    prev.onCopyPath !== next.onCopyPath ||
    prev.onCopyMagnet !== next.onCopyMagnet ||
    prev.onDeleteRequest !== next.onDeleteRequest
  ) {
    return false;
  }
  const a = prev.group.torrents;
  const b = next.group.torrents;
  if (prev.group.key !== next.group.key || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
    const id = a[i].transferId;
    if (prev.selected.has(id) !== next.selected.has(id)) return false;
    if (prev.pendingActions[id] !== next.pendingActions[id]) return false;
    if ((prev.highlightedTransferId === id) !== (next.highlightedTransferId === id)) return false;
  }
  return true;
}

export const DownloadGroupRow = memo(function DownloadGroupRow({
  group,
  expanded,
  pendingActions,
  selected,
  highlightedTransferId = null,
  openingHash,
  onToggleExpand,
  onToggleGroupSelect,
  onToggleSelect,
  onAction,
  onActionMany,
  onOpenFolder,
  onOpenFile,
  onCopyPath,
  onCopyMagnet,
  onDeleteRequest,
  wantedGroups = [],
  wantedState,
}: DownloadGroupRowProps) {
  const panelId = useId();
  const head = group.torrents[0];
  const titleHref = downloadTitleHref(head);
  const transferIds = group.torrents.map((torrent) => torrent.transferId);
  const selectedCount = transferIds.filter((id) => selected.has(id)).length;
  const allSelected = transferIds.length > 0 && selectedCount === transferIds.length;
  const pendingAction = group.torrents.map((torrent) => pendingActions[torrent.transferId]).find(Boolean);
  const chip = rollupChip(group);
  return (
    <div
      data-download-group
      data-group-key={group.key}
      data-group-error={group.status === "error" || chip.failing ? "true" : undefined}
      className={!expanded ? "cv-download-row" : undefined}
    >
      <div
        className={cn(
          "relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2.5 px-2.5 py-3.5 transition-colors sm:items-center sm:gap-3.5 sm:px-3",
          allSelected ? "bg-brand-dim/80" : "hover:bg-white/[0.035]",
        )}
        aria-busy={Boolean(pendingAction)}
      >
        <button
          type="button"
          className="absolute inset-0 z-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() => onToggleExpand(group.key)}
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={`${expanded ? "Collapse" : "Expand"} downloads for ${group.title}`}
          data-group-details
        >
          <span className="sr-only">{expanded ? "Collapse" : "Expand"} downloads for {group.title}</span>
        </button>
        <label className="relative z-10 flex size-11 -m-1.5 shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:size-auto sm:p-1 pointer-coarse:size-11">
          <Checkbox
            checked={allSelected ? true : selectedCount > 0 ? "indeterminate" : false}
            onCheckedChange={() => onToggleGroupSelect(transferIds)}
            aria-label={`Select all of ${group.title}`}
            className="shrink-0"
          />
        </label>
        <div className="pointer-events-none min-w-0">
          <DownloadGroupSummary group={group} titleHref={null} posterUrl={head.posterUrl} wantedGroups={wantedGroups} />
        </div>
        <div className="relative z-10 flex items-center justify-end gap-1">
          <DownloadActionPending action={pendingAction} />
          <WantedMenuActions
            groups={wantedGroups}
            onChanged={wantedState.reload}
            setRows={wantedState.setRows}
            label={`More actions for ${group.title}`}
            triggerProps={{ "data-group-more": "" }}
          >
            {groupMenuItems({ torrents: group.torrents, pending: Boolean(pendingAction), onActionMany, onDeleteRequest })}
          </WantedMenuActions>
          <ChevronRight
            aria-hidden
            className={cn(
              "pointer-events-none size-4 text-muted-foreground transition-transform duration-150",
              expanded && "rotate-90",
            )}
          />
        </div>
      </div>
      {expanded ? (
        <DownloadGroupExpanded
          id={panelId}
          group={group}
          titleHref={titleHref}
          pendingActions={pendingActions}
          selected={selected}
          highlightedTransferId={highlightedTransferId}
          openingHash={openingHash}
          onToggleSelect={onToggleSelect}
          onAction={onAction}
          onOpenFolder={onOpenFolder}
          onOpenFile={onOpenFile}
          onCopyPath={onCopyPath}
          onCopyMagnet={onCopyMagnet}
          onDeleteRequest={onDeleteRequest}
          wantedGroups={wantedGroups}
          wantedState={wantedState}
        />
      ) : null}
    </div>
  );
}, sameGroupRowProps);
