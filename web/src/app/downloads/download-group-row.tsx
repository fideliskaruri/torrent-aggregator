import { DownloadActionPending } from "./download-action-pending";
import { ChevronRight } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { SeriesGroup } from "./grouping";
import { rollupChip } from "./release-display";
import { DownloadGroupSummary } from "./download-group-summary";
import { groupMenuItems } from "./row-menu";
import type { ClientTorrent } from "./types";
import type { WantedGroup } from "./wanted-groups";
import { WantedMenuActions } from "./wanted-menu-actions";
import type { useDownloads } from "./use-downloads";

type WantedState = ReturnType<typeof useDownloads>["wanted"];

export function DownloadGroupRow({
  group,
  pendingActions,
  selected,
  onToggleGroupSelect,
  onOpenDetails,
  onActionMany,
  onDeleteRequest,
  wantedGroups = [],
  wantedState,
}: {
  group: SeriesGroup<ClientTorrent>;
  pendingActions: Record<string, string>;
  selected: Set<string>;
  onToggleGroupSelect: (transferIds: string[]) => void;
  onOpenDetails: (key: string, opener?: EventTarget | null) => void;
  onActionMany: (act: "pause" | "resume", transfers: ClientTorrent[]) => void;
  onDeleteRequest: (torrents: ClientTorrent[]) => void;
  wantedGroups: readonly WantedGroup[];
  wantedState: WantedState;
}) {
  const head = group.torrents[0];
  const transferIds = group.torrents.map((torrent) => torrent.transferId);
  const selectedCount = transferIds.filter((id) => selected.has(id)).length;
  const allSelected = transferIds.length > 0 && selectedCount === transferIds.length;
  const pendingAction = group.torrents.map((torrent) => pendingActions[torrent.transferId]).find(Boolean);
  const chip = rollupChip(group);
  return (
    <div className={cn(
      "relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 px-3 py-2.5 transition-colors max-md:pl-4 sm:items-center sm:gap-3",
      allSelected ? "bg-brand-dim" : "hover:bg-muted/60",
    )} aria-busy={Boolean(pendingAction)} data-download-group data-group-key={group.key}
      data-group-error={group.status === "error" || chip.failing ? "true" : undefined}>
      <button type="button" className="absolute inset-0 z-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={(event) => onOpenDetails(group.key, event.currentTarget)}
        aria-label={`Open downloads for ${group.title}`} data-group-details><span className="sr-only">Open downloads for {group.title}</span></button>
      <label className="relative z-10 flex size-11 -m-1.5 shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:size-auto sm:p-1 pointer-coarse:size-11">
        <Checkbox checked={allSelected ? true : selectedCount > 0 ? "indeterminate" : false}
          onCheckedChange={() => onToggleGroupSelect(transferIds)}
          aria-label={`Select all of ${group.title}`} className="shrink-0"/>
      </label>
      <div className="pointer-events-none min-w-0"><DownloadGroupSummary group={group} titleHref={null} posterUrl={head.posterUrl}
        wantedGroups={wantedGroups} /></div>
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
}
