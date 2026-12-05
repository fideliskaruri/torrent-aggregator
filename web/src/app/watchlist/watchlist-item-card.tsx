import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { Calendar, Download, Ellipsis, HardDrive, Search, Unplug, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/number-field";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/tf/confirm-dialog";
import { TitleCard } from "@/components/browse/title-card";
import type { RailItem } from "@/lib/browse";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { QualityOptions } from "@/components/settings/quality-options";
import type { WatchlistItem } from "@/lib/api/watchlist-types";
import { SEARCH_HREF } from "@/lib/navigation";
import { isSeriesMediaType, searchCategoryForMediaType } from "@/lib/metadata/media-type";
import { titlePath } from "@/components/title/work-key";
import { toast } from "@/lib/toast";
import { itemLibraryStatus, libraryStatusLine, libraryStorageWait } from "@/components/library/library-state";
import { audioCheckSummary } from "@/lib/library/audio-check";
import { WatchlistDeleteFiles } from "./watchlist-delete-files";
import type { WatchlistPatch, WatchlistUpdateOptions } from "./use-watchlist";
import { LoadingGlyph } from "@/components/ui/loading";
import { MediaPlayButton } from "@/components/tf/media-play-button";
import { useCapabilities } from "@/lib/capabilities";
import { useFeatures } from "@/lib/features";
import { openMediaFile } from "@/lib/open-download";

type WatchlistUpdate = WatchlistPatch;

type UpdateWatchlistItem = (body: WatchlistUpdate, options?: WatchlistUpdateOptions) => Promise<WatchlistItem | null>;

export function WatchlistItemCard({
  item,
  readOnly,
  onUpdate,
  onRemove,
  onRefresh,
  selecting = false,
}: {
  item: WatchlistItem;
  readOnly: boolean;
  onUpdate: UpdateWatchlistItem;
  onRemove: (id: string, savedRevision?: string) => Promise<void>;
  onRefresh: () => void;
  selecting?: boolean;
}) {
  const capabilities = useCapabilities();
  const features = useFeatures();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [deleteFilesOpen, setDeleteFilesOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const removeTarget = useRef<{ id: string; revision?: string } | null>(null);
  const removingRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const titleHref = item.workKey?.trim()
    ? titlePath(item.workKey, {
        title: item.title,
        mediaType: item.mediaType,
        season: item.cursorSeason ?? item.fromSeason,
      })
    : null;
  const category = searchCategoryForMediaType(item.mediaType) ?? "tv";
  const searchHref = `${SEARCH_HREF}?q=${encodeURIComponent(item.title)}&category=${category}`;
  const status = libraryStatusLine(item);
  const state = itemLibraryStatus(item);
  const mediaType = item.mediaType.trim().toLowerCase();
  const mediaTypeLabel =
    mediaType === "movie" ? "Movie" :
      mediaType === "tv" || mediaType === "series" ? "Series" :
        mediaType === "anime" ? "Anime" :
          item.mediaType;
  const hasFiles = Boolean(item.hasFiles || item.ready);
  const audio = audioCheckSummary(item, isSeriesMediaType(item.mediaType));

  async function remove() {
    const target = removeTarget.current;
    if (!target || removingRef.current) return;
    removingRef.current = true;
    setRemoving(true);
    try {
      await onRemove(target.id, target.revision);
      if (!alive.current) return;
      setConfirmRemove(false);
      toast.success("Removed from Watchlist");
    } catch (error) {
      if (alive.current) toast.error(error instanceof Error ? error.message : "Could not remove this title. Try again.");
    } finally {
      removingRef.current = false;
      if (alive.current) setRemoving(false);
    }
  }

  const comingUpFilm = state === "coming_up" && !isSeriesMediaType(item.mediaType);
  const subtitle = `${mediaTypeLabel} · ${hasFiles ? "On device" : state === "idle" ? "Saved" : status.text}`;
  const card: RailItem = {
    id: item.id, workKey: item.workKey, title: item.title, subtitle,
    posterUrl: item.posterUrl, backdropUrl: null, availability: hasFiles ? "ready" : null,
    infoHash: null, watchListItemId: item.id, mediaType: item.mediaType,
    season: null, episode: null, href: titleHref ?? searchHref,
    releaseDate: comingUpFilm ? item.nextReleaseAt : null,
    action: { kind: "search", label: "Details", href: titleHref ?? searchHref, disabled: false, reason: null, request: null },
  };
  const badgeClass = "pointer-events-none min-w-0 justify-start border-border bg-card px-1 py-1 leading-none";
  const storage = libraryStorageWait(item);
  const stateBadge =
    storage ? (
      <Link
        to="/settings?tab=folders"
        aria-label={`${storage.label}: ${item.title}`}
        className="pointer-events-auto flex min-h-11 min-w-0 items-end rounded-md"
      >
        <Badge variant="outline" className={cn(badgeClass, "text-warning")}>
          {storage.state === "waiting_drive" ? <Unplug aria-hidden /> : <TriangleAlert aria-hidden />}
          <span className="truncate">{storage.short}</span>
        </Badge>
      </Link>
    ) : state === "looking" ? (
      <Link to={searchHref} aria-label={`Pick a copy of ${item.title}`} className="pointer-events-auto flex min-h-11 min-w-0 items-end rounded-md">
        <Badge variant="info" className={badgeClass}>
          <Search aria-hidden className="size-3 shrink-0" />
          <span className="truncate">Pick a copy</span>
        </Badge>
      </Link>
    ) : state === "downloading" ? (
      <Link to="/downloads" aria-label={`View download of ${item.title}`} className="pointer-events-auto flex min-h-11 min-w-0 items-end rounded-md">
        <Badge variant="info" className={badgeClass}>
          <Download aria-hidden />
          <span className="truncate">Downloading</span>
        </Badge>
      </Link>
    ) : audio.label && (audio.kind === "wrong-audio" || audio.kind === "failed") ? (
      <Badge variant="danger" className={badgeClass} data-card-audio={audio.kind} title={audio.label}>
        <TriangleAlert aria-hidden /><span className="truncate">{audio.label}</span>
      </Badge>
    ) : hasFiles ? (
      <Badge variant="success" className={cn(badgeClass, "text-success")} data-card-owned>
        <HardDrive aria-hidden /><span className="truncate">On device</span>
      </Badge>
    ) : state === "coming_up" ? (
      <Badge className={cn(badgeClass, "pointer-events-none text-muted-foreground")}>
        <Calendar aria-hidden /><span className="truncate">Upcoming</span>
      </Badge>
    ) : null;

  return (
    <article
      className="group relative min-w-0"
      data-library-card
      data-library-state={state}
    >
      <TitleCard item={card} as="div" layout="grid" presentation="artwork" actions="none" chip={null} />

      <div className="pointer-events-none absolute inset-x-0 top-0 z-[3] aspect-[2/3]">
        {!selecting && stateBadge ? (
          <div className="absolute inset-x-0 bottom-0 flex min-w-0 rounded-b-lg bg-gradient-to-t from-black/75 via-black/30 to-transparent px-1.5 pb-1.5 pt-8">
            {stateBadge}
          </div>
        ) : null}
        {!selecting && hasFiles && !storage && (item.jellyfin?.playUrl || item.playableMediaFileId) ? (
          <div className="pointer-events-auto absolute left-0 top-0 flex size-11 items-start justify-start">
            <MediaPlayButton name={item.title} jellyfinUrl={item.jellyfin?.playUrl}
              nativeAvailable={!readOnly && capabilities.canSeePaths && features.openFolder &&
                !isSeriesMediaType(item.mediaType) && Boolean(item.playableMediaFileId)}
              onOpenNative={async () => { if (item.playableMediaFileId) await openMediaFile(item.playableMediaFileId, "open"); }}
              label="" variant="ghost" size="icon" className="size-11 bg-transparent before:absolute before:inset-1.5 before:rounded-md before:border before:border-border before:bg-card/95 [&>span:first-child]:relative"
              data-library-play />
          </div>
        ) : null}

        {!selecting ? <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={removing ? `Removing ${item.title} from Watchlist` : `More actions for ${item.title}`}
              aria-busy={removing}
              disabled={removing}
              data-library-more
              className={cn(
                "pointer-events-auto absolute right-0 top-0 flex size-11 items-start justify-end p-1.5 outline-none transition-opacity duration-150",
                "[@media(hover:hover)_and_(pointer:fine)]:md:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100",
                "[&:focus-visible>span]:ring-2 [&:focus-visible>span]:ring-ring",
              )}
            >
              <span className="flex size-7 items-center justify-center rounded-md border border-border bg-card/90 text-foreground shadow-sm hover:bg-card">
                {removing ? <LoadingGlyph className="size-4" /> : <Ellipsis aria-hidden className="size-4" />}
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {!readOnly ? (
              <DropdownMenuItem onSelect={() => setSettingsOpen(true)}>Settings</DropdownMenuItem>
            ) : null}
            <DropdownMenuItem asChild>
              <Link to={searchHref}>Search manually</Link>
            </DropdownMenuItem>
            {!readOnly && hasFiles ? (
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => setDeleteFilesOpen(true)}
                data-delete-files
              >
                Delete files
              </DropdownMenuItem>
            ) : null}
            {!readOnly ? (
              <DropdownMenuItem
                variant="destructive"
                disabled={removing || !item.savedRevision}
                onSelect={() => {
                  removeTarget.current = { id: item.savedId ?? item.id, revision: item.savedRevision ?? undefined };
                  if (item.automation?.enabled ?? item.monitored) setConfirmRemove(true);
                  else void remove();
                }}
                data-remove-from-library
              >
                Remove from Watchlist
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu> : null}
      </div>

      {!readOnly ? (
        <WatchlistSettingsDialog
          item={item}
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          onUpdate={onUpdate}
        />
      ) : null}
      {!readOnly && hasFiles ? (
        <WatchlistDeleteFiles
          item={item}
          onDeleted={onRefresh}
          open={deleteFilesOpen}
          onOpenChange={setDeleteFilesOpen}
        />
      ) : null}
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        contentData={{ "data-remove-from-library": true }}
        title="Remove from Watchlist?"
        description={`“${item.title}” will leave your Watchlist. Auto-download stays on. Your files and accepted downloads are kept.`}
        variant="default"
        busy={removing}
        confirmLabel="Remove from Watchlist"
        onConfirm={() => void remove()}
      />
    </article>
  );
}

function WatchlistSettingsDialog({
  item,
  open,
  onOpenChange,
  onUpdate,
}: {
  item: WatchlistItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdate: UpdateWatchlistItem;
}) {
  const startSeasonId = useId();
  const [monitored, setMonitored] = useState(Boolean(item.monitored));
  const [status, setStatus] = useState(item.status);
  const [startSeason, setStartSeason] = useState(
    String(item.fromSeason ?? item.cursorSeason ?? ""),
  );
  const [preferredResolution, setPreferredResolution] = useState<number | null>(
    item.preferredResolution ?? null,
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const session = useRef(0);
  const wasOpen = useRef(false);
  const baseline = useRef(item);
  const series = isSeriesMediaType(item.mediaType);
  const seasonNumber = startSeason ? Number(startSeason) : null;
  const validSeason =
    seasonNumber == null ||
    (Number.isInteger(seasonNumber) && seasonNumber >= 1 && seasonNumber <= 99);

  useEffect(() => {
    if (!open) { wasOpen.current = false; return; }
    if (wasOpen.current) return;
    wasOpen.current = true;
    session.current++;
    baseline.current = item;
    setSaveError(null);
    setMonitored(Boolean(item.monitored));
    setStatus(item.status);
    setStartSeason(String(item.fromSeason ?? item.cursorSeason ?? ""));
    setPreferredResolution(item.preferredResolution ?? null);
  }, [item, open]);

  async function save() {
    if (!validSeason || savingRef.current) return;
    const original = baseline.current;
    const capturedSession = session.current;
    const automationChanged = monitored !== Boolean(original.automation?.enabled ?? original.monitored);
    const scopeChanged = series && seasonNumber != null &&
      startSeason !== String(original.fromSeason ?? original.cursorSeason ?? "");
    const revision = original.automation?.revision ?? original.automationRevision;
    if ((automationChanged || scopeChanged) && !revision) {
      setSaveError("Close and reopen these settings before changing auto-download.");
      return;
    }
    savingRef.current = true;
    setSaveError(null);
    setSaving(true);
    const body: WatchlistUpdate = { id: original.id };
    if (status !== original.status) body.status = status;
    if (automationChanged || scopeChanged) {
      body.monitored = monitored;
      body.automationRevision = revision ?? undefined;
    }
    if (scopeChanged) {
      body.fromSeason = seasonNumber;
      body.fromEpisode = 1;
    }
    if (preferredResolution !== (original.preferredResolution ?? null)) {
      body.preferredResolution = preferredResolution;
    }
    try {
      const updatedItem = await onUpdate(body, { onError: message => {
        if (wasOpen.current && session.current === capturedSession) setSaveError(message);
      } });
      if (updatedItem && wasOpen.current && session.current === capturedSession) onOpenChange(false);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
        data-library-settings
      >
        <DialogHeader className="shrink-0 border-b border-border p-4 pr-12 sm:p-5 sm:pr-12">
          <DialogTitle>Watchlist settings</DialogTitle>
          <DialogDescription>{item.title}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-5 overflow-y-auto p-4 sm:p-5" data-library-settings-body>
          <Label className="flex min-h-11 items-center justify-between gap-3">
            <span className="text-sm text-foreground">Auto-download</span>
            <Switch
              checked={monitored}
              onCheckedChange={setMonitored}
              aria-label={`Auto-download ${item.title}`}
              data-library-monitored
            />
          </Label>
          {series ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Label htmlFor={startSeasonId} className="text-sm text-foreground">Start season</Label>
              <NumberField
                id={startSeasonId}
                min={1}
                max={99}
                value={startSeason}
                onValueChange={setStartSeason}
                label={`Start season for ${item.title}`}
                invalid={!validSeason}
              />
            </div>
          ) : null}
          <div className="space-y-2">
            <Label className="text-sm text-foreground">Quality minimum</Label>
            <QualityOptions
              name={`library-quality-${item.id}`}
              value={preferredResolution}
              onChange={setPreferredResolution}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 px-2"
              onClick={() => setPreferredResolution(null)}
              disabled={preferredResolution == null}
            >
              No minimum
            </Button>
          </div>
          <Label className="block space-y-1.5">
            <span className="text-sm text-foreground">Watch status</span>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger
                aria-label={`Watch status for ${item.title}`}
                className="min-h-11"
                data-library-status
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(
                  [
                    ["planned", "Planned"],
                    ["watching", "Watching"],
                    ["completed", "Completed"],
                    ["dropped", "Dropped"],
                  ] as const
                ).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Label>
        </div>
        {saveError ? <p role="alert" className="shrink-0 px-4 pb-3 text-sm text-destructive sm:px-5" data-library-settings-error>{saveError}</p> : null}
        <DialogFooter className="m-0 shrink-0 border-t border-border p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:p-5">
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => onOpenChange(false)}
            data-library-settings-dismiss
          >
            {saving ? "Close" : "Cancel"}
          </Button>
          <Button
            type="button"
            className="relative min-h-11"
            disabled={saving || !validSeason}
            aria-busy={saving}
            onClick={() => void save()}
            data-library-settings-save
          >
            <span className={saving ? "opacity-0" : undefined}>Save settings</span>
            {saving ? <span className="absolute inset-0 flex items-center justify-center"><LoadingGlyph className="size-4" /></span> : null}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
