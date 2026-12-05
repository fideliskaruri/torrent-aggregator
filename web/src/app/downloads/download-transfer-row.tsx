import { DownloadActionPending } from "./download-action-pending";
/**
 * The one download row (a film on the page, an episode in the series dialog)
 * and the one series summary (the page's group row and the dialog's header).
 */
import { memo, useEffect, useId, useRef, useState, type HTMLAttributes } from "react";
import { HardDrive } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatBytes,formatEta,formatSpeed } from "@/lib/format";
import { useDisplayPath,useFeatures } from "@/lib/features";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible,CollapsibleTrigger } from "@/components/ui/collapsible";
import { progressPercent } from "@/components/tf/active-row-state";
import { rowStateBadge, showsProgressBar } from "./release-display";
import {
rowAttr,
torrentRowMenuItems,
type TorrentRowMenuHandlers,
type TransferRowKind,
} from "./row-menu";
import { TransferProgress,transferBarTone } from "./transfer-progress";
import type { ClientTorrent } from "./types";
import { transferTitleParts } from "./download-transfer-title";
import { DownloadRowActions } from "./download-row-actions";
import { SearchingBadge } from "./searching-badge";
import { audioCheckSummary } from "@/lib/library/audio-check";
import { WantedMenuActions } from "./wanted-menu-actions";
import type { WantedGroup } from "./wanted-groups";
import type { useDownloads } from "./use-downloads";
type WantedState = ReturnType<typeof useDownloads>["wanted"];

export interface DownloadTransferRowProps extends TorrentRowMenuHandlers {
  torrent: ClientTorrent;
  pendingAction?: string;
  /** `torrent` is a film row on the page; `episode` a card in the series dialog. */
  kind: TransferRowKind;
  /** The film's name, or the episode label ("E05"). */
  title: string;
  /** Films link to their title page and show a poster; episodes do neither. */
  titleHref?: string | null;
  posterUrl?: string | null;
  showThumb?: boolean;
  isSelected: boolean;
  highlighted: boolean;
  openingHash: string | null;
  onToggleSelect: (transferId: string, additive: boolean) => void;
  wantedGroups?: readonly WantedGroup[];
  wantedState: WantedState;
}

export const DownloadTransferRow = memo(function DownloadTransferRow({
  torrent: t,
  pendingAction,
  kind,
  title,
  titleHref = null,
  posterUrl,
  showThumb = false,
  isSelected,
  highlighted,
  openingHash,
  onToggleSelect,
  wantedGroups = [],
  wantedState,
  ...handlers
}: DownloadTransferRowProps) {
  const { onAction, onOpenFile } = handlers;
  const { openFolder } = useFeatures();
  const displayPath = useDisplayPath();
  const card = kind === "episode";
  const pct = progressPercent(t.progress);
  const badge = rowStateBadge(t);
  const audio = audioCheckSummary(t, t.isSeries && (t.mediaFiles?.length ?? 0) > 1);
  const busy = openingHash === t.transferId;
  // A pack's largest file is one episode of many, so a pack only gets Show in folder.
  const canOpen = openFolder && t.actions.open;
  const errorMessage = t.status === "error" ? t.statusLabel : null;
  const [errorExpanded, setErrorExpanded] = useState(false);
  const showEta = !t.packed && ["downloading", "finishing", "waiting"].includes(t.status) &&
    t.eta != null && t.eta > 0;
  const speed = ["downloading", "finishing", "waiting"].includes(t.status) && t.dlspeed > 0
    ? formatSpeed(t.dlspeed) : null;
  const done = t.status === "ready";
  const quality = t.quality.label;
  const heading = transferTitleParts({ title, href: titleHref, posterUrl });
  const rowRef = useRef<HTMLDivElement>(null);
  const selectionId = useId();
  // Bring the linked row into view and give it focus, so the keyboard and a
  // screen reader start from the download the user asked to see.
  useEffect(() => {
    if (!highlighted) return;
    rowRef.current?.scrollIntoView({ block: "center" });
    rowRef.current?.focus({ preventScroll: true });
  }, [highlighted]);

  const menuItems = torrentRowMenuItems({ torrent: t, kind, busy, pending: Boolean(pendingAction), displayPath, handlers });
  const menu = (
    <WantedMenuActions groups={wantedGroups} onChanged={wantedState.reload} setRows={wantedState.setRows}
      label={`More actions for ${title}`} triggerProps={rowAttr(kind, "more")}>
      {menuItems}
    </WantedMenuActions>
  );

  // Owner contract: a film row is passive. The checkbox is its only selection
  // control and the title link is its only navigation, so a click on the row
  // body must neither toggle nor replace the current selection. Episode cards
  // use that same passive container; their identity labels the checkbox rather
  // than nesting independent commands inside a second interactive role.
  // A deep-linked row still scrolls into view and takes focus; -1 keeps the
  // passive film row out of the Tab order now that it is not a control.
  const rowProps: HTMLAttributes<HTMLDivElement> = { tabIndex: highlighted ? -1 : undefined };

  return (
    <div
      ref={rowRef}
      className={cn(
        "group transition-colors",
        card
          ? "flex min-w-0 flex-col gap-2 border-b border-white/[0.07] px-1.5 py-3"
          : "cv-download-row grid grid-cols-1 sm:grid-cols-[auto_minmax(0,1fr)_auto] gap-2 sm:gap-3.5 items-center px-2.5 py-3.5 sm:px-3",
        isSelected ? "bg-brand-dim/80" : "hover:bg-white/[0.035]",
        highlighted && "ring-2 ring-inset ring-brand",
      )}
      {...(card ? { "data-episode-card": "" } : { "data-client-torrent": "" })}
      data-highlighted={highlighted || undefined}
      {...rowProps}
      aria-busy={Boolean(pendingAction)}
      data-transfer-id={t.transferId}
      data-hash={t.hash}
      data-torrent-error={t.status === "error" ? "true" : undefined}
      title={t.name}
    >
      <div className={cn("flex gap-2", card ? "items-start" : "items-center sm:contents")}>
        <label className={cn("flex size-11 -m-1.5 shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:size-auto sm:p-1 pointer-coarse:size-11 max-md:z-[1]", card && "mt-0.5")}>
          <Checkbox
            id={selectionId}
            checked={isSelected}
            onCheckedChange={() => onToggleSelect(t.transferId, true)}
            aria-label={`Select ${title}`}
            className="shrink-0"
          />
        </label>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start gap-2.5">
            {showThumb ? heading.thumb : null}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  {card ? (
                    <label htmlFor={selectionId} className="cursor-pointer font-mono text-[13px] font-medium tabular-nums text-foreground">{title}</label>
                  ) : (
                    heading.text
                  )}
                </div>
                {!card ? <div className="shrink-0 sm:hidden">{menu}</div> : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  variant={badge.variant}
                  title={t.filesMissing ? "The downloaded files are no longer on disk" : undefined}
                  {...rowAttr(kind, "state")}
                  data-files-missing={t.filesMissing || undefined}
                >
                  {done && !t.filesMissing ? <HardDrive className="h-3 w-3" aria-hidden /> : null}
                  {badge.label}
                </Badge>
                <DownloadActionPending action={pendingAction} />
                {!card ? <SearchingBadge groups={wantedGroups} /> : null}
                {audio.label ? (
                  <Badge
                    variant={audio.kind === "wrong-audio" || audio.kind === "failed" ? "danger" : "info"}
                    data-row-audio={audio.kind}
                  >
                    {audio.label}
                  </Badge>
                ) : null}
                {/*
                  One quality tag at most (resolution).
 Source tags, peers and
                  the folder path are torrent mechanics: they live in the
                  menu's Details.
                */}
                {quality ? <Badge variant="outline" data-quality>{quality}</Badge> : null}
                {t.sizeBytes > 0 || showEta ? (
                  <span className="text-[12px] text-subtle-foreground tabular-nums">
                    {[t.sizeBytes > 0 ? formatBytes(t.sizeBytes) : null, showEta ? formatEta(t.eta) : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                ) : null}
              </div>
              {errorMessage ? (
                // One line keeps a list of failed rows scannable; the full
                // text is on hover and one tap away.
                <Collapsible open={errorExpanded} onOpenChange={setErrorExpanded}>
                  <CollapsibleTrigger
                    title={errorMessage}
                    className="block w-full truncate rounded-sm text-left text-[12px] leading-snug text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:whitespace-normal max-md:min-h-11 pointer-coarse:min-h-11"
                    {...rowAttr(kind, "error-message")}
                  >
                    {errorMessage}
                  </CollapsibleTrigger>
                </Collapsible>
              ) : null}
              {showsProgressBar(t) ? (
                <TransferProgress
                  percent={pct}
                  tone={transferBarTone(t.status)}
                  label={`${title} download progress`}
                  speed={speed}
                  className="pt-0.5"
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {card ? (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <DownloadRowActions torrent={t} title={title} kind={kind} busy={busy} pending={Boolean(pendingAction)} canOpen={canOpen}
              onAction={onAction} onOpenFile={onOpenFile} />
          </div>
          {menu}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2 lg:gap-1.5">
          <DownloadRowActions torrent={t} title={title} kind={kind} busy={busy} pending={Boolean(pendingAction)} canOpen={canOpen}
            onAction={onAction} onOpenFile={onOpenFile} />
          <div className="hidden sm:block">{menu}</div>
        </div>
      )}
    </div>
  );
});
