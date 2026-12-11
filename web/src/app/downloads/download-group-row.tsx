import { memo } from "react";
import { ChevronRight } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { DownloadActionPending } from "./download-action-pending";
import { DownloadGroupSummary } from "./download-group-summary";
import { downloadTitleHref } from "./download-links";
import type { SeriesGroup } from "./grouping";
import { rollupChip } from "./release-display";
import { groupMenuItems } from "./row-menu";
import type { ClientTorrent } from "./types";
import type { WantedGroup } from "./wanted-groups";
import { WantedMenuActions } from "./wanted-menu-actions";
import type { useDownloads } from "./use-downloads";

type WantedState = ReturnType<typeof useDownloads>["wanted"];

type DownloadGroupRowProps = {
  group: SeriesGroup<ClientTorrent>;
  pendingActions: Record<string, string>;
  selected: Set<string>;
  onToggleGroupSelect: (transferIds: string[]) => void;
  onOpenDetails: (key: string, opener?: EventTarget | null) => void;
  onActionMany: (act: "pause" | "resume", transfers: ClientTorrent[]) => void;
  onDeleteRequest: (torrents: ClientTorrent[]) => void;
  wantedGroups: readonly WantedGroup[];
  wantedState: WantedState;
};

// Re-render only when this group's own rows, selection or pending state change, not on every 1 Hz progress tick of other groups.
function sameGroupRowProps(prev: DownloadGroupRowProps, next: DownloadGroupRowProps): boolean {
  if (
    prev.wantedGroups !== next.wantedGroups ||
    prev.wantedState !== next.wantedState ||
    prev.onToggleGroupSelect !== next.onToggleGroupSelect ||
    prev.onOpenDetails !== next.onOpenDetails ||
    prev.onActionMany !== next.onActionMany ||
    prev.onDeleteRequest !== next.onDeleteRequest
  ) return false;
  const a = prev.group.torrents;
  const b = next.group.torrents;
  if (prev.group.key !== next.group.key || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
    const id = a[i].transferId;
    if (prev.selected.has(id) !== next.selected.has(id)) return false;
    if (prev.pendingActions[id] !== next.pendingActions[id]) return false;
  }
  return true;
}

export const DownloadGroupRow = memo(function DownloadGroupRow({
  group,
  pendingActions,
  selected,
  onToggleGroupSelect,
  onOpenDetails,
  onActionMany,
  onDeleteRequest,
  wantedGroups = [],
  wantedState,
}: DownloadGroupRowProps) {
  const head = group.torrents[0];
  const transferIds = group.torrents.map((torrent) => torrent.transferId);
  const selectedCount = transferIds.filter((id) => selected.has(id)).length;
  const allSelected = transferIds.length > 0 && selectedCount === transferIds.length;
  const pendingAction = group.torrents.map((torrent) => pendingActions[torrent.transferId]).find(Boolean);
  const chip = rollupChip(group);
  return (
    <div
      className={cn(
        "cv-download-row relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2.5 px-2.5 py-3.5 transition-colors sm:items-center sm:gap-3.5 sm:px-3",
        allSelected ? "bg-brand-dim" : "hover:bg-muted/60",
      )}
      aria-busy={Boolean(pendingAction)}
      data-download-group
      data-group-key={group.key}
      data-group-error={group.status === "error" || chip.failing ? "true" : undefined}
    >
      {/* Clicking anywhere on the row opens the series popup. */}
      <button
        type="button"
        className="absolute inset-0 z-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={(event) => onOpenDetails(group.key, event.currentTarget)}
        aria-label={`Open downloads for ${group.title}`}
        data-group-details
      >
        <span className="sr-only">Open downloads for {group.title}</span>
      </button>
      <label className="relative z-10 flex size-11 -m-1.5 shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:size-auto sm:p-1 pointer-coarse:size-11">
        <Checkbox
          checked={allSelected ? true : selectedCount > 0 ? "indeterminate" : false}
          onCheckedChange={() => onToggleGroupSelect(transferIds)}
          aria-label={`Select all of ${group.title}`}
          className="shrink-0"
        />
      </label>
      {/* Only the poster and the title are links (open the title page); the rest of the row falls through to the popup button. */}
      <div className="pointer-events-none min-w-0 [&_a]:pointer-events-auto [&_a]:relative [&_a]:z-10">
        <DownloadGroupSummary group={group} titleHref={downloadTitleHref(head)} posterUrl={head.posterUrl} wantedGroups={wantedGroups} />
      </div>
      <div className="relative z-10 flex items-center justify-end gap-1">
        <DownloadActionPending action={pendingAction} />
        <WantedMenuActions groups={wantedGroups} onChanged={wantedState.reload} setRows={wantedState.setRows}
          label={`More actions for ${group.title}`} triggerProps={{ "data-group-more": "" }}>
          {groupMenuItems({ torrents: group.torrents, pending: Boolean(pendingAction), onActionMany, onDeleteRequest })}
        </WantedMenuActions>
        <ChevronRight aria-hidden className="pointer-events-none size-4 text-muted-foreground" />
      </div>
    </div>
  );
}, sameGroupRowProps);
