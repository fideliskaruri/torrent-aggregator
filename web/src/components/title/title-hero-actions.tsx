import { DOWNLOAD_BUTTON_LABELS } from "./title-download-state";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Layers,
  Loader2,
  MoreHorizontal,
  Play,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router";
import { MediaPlayButton } from "@/components/tf/media-play-button";
import { ConfirmDialog } from "@/components/tf/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { audioCheck } from "@/lib/library/audio-check";
import { FIND_ANOTHER_SOURCE_LABEL } from "@/components/releases/find-another-source";
import { completedSourceMediaFileId } from "@/components/releases/completed-source";
import { openReleasePicker } from "@/components/releases/release-picker-store";
import {
  stopWanted,
  tryWantedNow,
  wantedRemoveDescription,
} from "@/components/wanted/wanted-actions";
import { AudioCheckNotice } from "./audio-check-notice";
import { ButtonBody } from "./button-body";
import { useLibraryControls } from "./library-controls";
import { useManualDownloadDestination } from "./manual-download-destination";
import { OwnedQuality } from "./owned-quality";
import { canOfferSeasonGrab } from "./season-grab-state";
import { DOWNLOAD_KEY } from "./title-actions";
import type { TitleContentViewModel } from "./use-title-content-view-model";

export function TitleHeroActions({ model }: { model: TitleContentViewModel }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [tryingWanted, setTryingWanted] = useState(false);
  const [confirmStopWanted, setConfirmStopWanted] = useState(false);
  const [stoppingWanted, setStoppingWanted] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const {
    payload,
    title,
    caps,
    ownedFilm,
    gated,
    filmAvailabilitySettled,
    heroExtrasPending,
    discoverEpisodes,
    discoveryPending,
    refetchExtras,
    canOpenFile,
    openingFile,
    openTitleFile,
    showDownload,
    downloadControl,
    titleTransfer,
    downloadLabel,
    downloadStatus,
    downloadCanRun,
    onAction,
    downloadAction,
    titleLooking,
    titleWanted,
    metaYear,
    canFindSource,
    findSourceHash,
    onFindAnother,
    seasons,
    activeSeason,
    activeSeasonGrabStatus,
    activeSeasonFullyOwned,
    requestSeasonGrab,
    requestAllSeasonsGrab,
    allSeasonsGrabbing,
    onLibraryChanged,
    titlePending,
  } = model;

  const manualDownload = useManualDownloadDestination(
    caps.canDownload
      ? {
          workKey: payload.workKey,
          title,
          mediaType: payload.mediaType,
          year: payload.year,
          format: payload.format,
          preferredResolution: model.preferredResolution,
          onAccepted: onLibraryChanged,
        }
      : undefined,
  );

  const libraryControls = useLibraryControls({
    workKey: payload.workKey,
    library: payload.library,
    isSeries: payload.isSeries,
    gated,
    settled: filmAvailabilitySettled,
    seasons: seasons.map((s) => s.season),
    releaseDate: payload.releaseDate,
    title,
    onChanged: onLibraryChanged,
    menuButtonRef,
    onRequestCloseMenu: () => setMenuOpen(false),
  });

  const playUrl = payload.jellyfin?.playUrl ?? null;
  const replacementFileId =
    !payload.isSeries && caps.canDownload && ownedFilm
      ? completedSourceMediaFileId(payload.owned)
      : null;

  const realSeasons = seasons
    .map((s) => s.season)
    .filter((n) => Number.isInteger(n) && n >= 1);

  // Movie primary CTA flags
  const moviePlayable = !payload.isSeries && Boolean(playUrl || canOpenFile);
  const offerManualDownload =
    caps.canDownload &&
    !payload.isSeries &&
    !gated &&
    !ownedFilm &&
    showDownload &&
    downloadCanRun &&
    !downloadControl.opensDownloads;
  const offerMoviePickRelease =
    caps.canDownload && !payload.isSeries && !gated;
  const offerDownloadAnyway =
    !payload.isSeries &&
    moviePlayable &&
    !ownedFilm &&
    showDownload &&
    caps.canDownload &&
    downloadCanRun;

  // Series primary CTA flags
  const canGrabActiveSeason =
    payload.isSeries &&
    caps.canDownload &&
    !gated &&
    activeSeason != null &&
    canOfferSeasonGrab(activeSeason);
  const seriesSeasonGrabBusy =
    activeSeasonGrabStatus.status === "pending" || allSeasonsGrabbing;
  const seriesSeasonGrabDisabled =
    seriesSeasonGrabBusy || activeSeasonGrabStatus.status === "done";
  const seriesPrimaryIsPlay =
    payload.isSeries && Boolean(playUrl) && (activeSeasonFullyOwned || !canGrabActiveSeason);
  const offerAllSeasons =
    payload.isSeries && caps.canDownload && !gated && realSeasons.length > 1;

  const wantedTargetName = metaYear ? `${title} (${metaYear})` : title;

  async function handleTryWantedNow() {
    if (tryingWanted) return;
    setTryingWanted(true);
    try {
      const ok = await tryWantedNow({
        workKey: payload.workKey,
        season: null,
        episode: null,
      });
      if (!ok) throw new Error("refused");
      toast.success(`Looking for ${wantedTargetName} now.`);
      setMenuOpen(false);
      await titleWanted.reload();
      onLibraryChanged();
    } catch {
      toast.error(`Couldn't start a search for ${wantedTargetName}. Try again.`);
    } finally {
      setTryingWanted(false);
    }
  }

  async function handleStopWanted() {
    if (stoppingWanted) return;
    setStoppingWanted(true);
    try {
      const ok = await stopWanted({
        workKey: payload.workKey,
        season: null,
        episode: null,
      });
      if (!ok) throw new Error("refused");
      toast.success(`Removed ${wantedTargetName}. TorrentFlow stopped looking for it.`);
      setConfirmStopWanted(false);
      await titleWanted.reload();
      onLibraryChanged();
    } catch {
      toast.error(`Couldn't remove ${wantedTargetName}. Try again.`);
    } finally {
      setStoppingWanted(false);
    }
  }

  const hasActionMenuItems = payload.isSeries
    ? Boolean(
        offerAllSeasons ||
          (seriesPrimaryIsPlay && canGrabActiveSeason) ||
          canGrabActiveSeason ||
          (!seriesPrimaryIsPlay && playUrl),
      )
    : Boolean(
        offerDownloadAnyway ||
          offerManualDownload ||
          offerMoviePickRelease ||
          (canFindSource && findSourceHash) ||
          titleLooking ||
          canOpenFile,
      );

  const showOverflowMenu =
    hasActionMenuItems || (caps.canManage && libraryControls.hasItems);

  return (
    <div
      className={cn(
        "mt-4 flex w-full min-w-0 flex-col gap-3 md:mt-5",
        titlePending || heroExtrasPending ? "min-h-11" : "empty:hidden",
      )}
      data-title-acquire
    >
      {ownedFilm && payload.owned ? (
        <div className="flex flex-wrap items-center gap-2">
          <OwnedQuality
            variant="title"
            owned={payload.owned}
            showRecovery={caps.canManage}
          />
          {caps.canManage ? (
            <AudioCheckNotice
              check={audioCheck(payload.owned)}
              name={title}
              onChanged={onLibraryChanged}
              hideFindAction={replacementFileId != null}
            />
          ) : null}
        </div>
      ) : null}

      <div
        className="flex w-full min-w-0 flex-nowrap items-center gap-2"
        data-title-action-row
      >
        {/* ONE Primary CTA */}
        {!payload.isSeries ? (
          moviePlayable ? (
            <MediaPlayButton
              name={title}
              jellyfinUrl={playUrl}
              nativeAvailable={canOpenFile}
              nativeBusy={openingFile === "play"}
              onOpenNative={() => openTitleFile("play")}
              disabled={openingFile !== null && openingFile !== "play"}
              label={playUrl ? "Play in Jellyfin" : "Play"}
              size="lg"
              className="min-h-11 min-w-0 flex-1 md:flex-none"
              data-title-play-jellyfin={playUrl ? true : undefined}
              data-title-play-local={!playUrl ? true : undefined}
            />
          ) : showDownload && caps.canDownload && downloadControl.opensDownloads ? (
            <Button
              asChild
              size="lg"
              className="relative min-h-11 min-w-0 flex-1 md:min-w-[9rem] md:flex-none"
            >
              <Link
                to="/downloads"
                data-title-download
                data-transfer-status={titleTransfer?.status}
                aria-label={`${downloadLabel}, view ${title} in Downloads`}
              >
                {titleTransfer?.status === "downloaded" ? (
                  <CheckCircle2 aria-hidden />
                ) : (
                  <Download aria-hidden />
                )}
                {downloadLabel}
              </Link>
            </Button>
          ) : showDownload && caps.canDownload ? (
            <Button
              type="button"
              size="lg"
              data-title-download
              data-action-kind="get"
              data-transfer-status={titleTransfer?.status}
              aria-label={`${downloadLabel}, ${title}`}
              title={downloadControl.error ?? undefined}
              aria-busy={downloadStatus === "pending" || undefined}
              disabled={!downloadCanRun}
              onClick={() => onAction(downloadAction, DOWNLOAD_KEY, title)}
              className="relative min-h-11 min-w-0 flex-1 md:min-w-[9rem] md:flex-none"
            >
              <ButtonBody reserve={DOWNLOAD_BUTTON_LABELS}
                pending={downloadStatus === "pending"}
                icon={
                  titleTransfer?.state === "looking" ? (
                    <Search aria-hidden />
                  ) : (
                    <Download aria-hidden />
                  )
                }
              >
                {downloadLabel}
              </ButtonBody>
            </Button>
          ) : heroExtrasPending && caps.canDownload && !ownedFilm ? (
            <div
              aria-hidden="true"
              className="h-11 flex-1 animate-pulse rounded-md bg-muted md:w-36 md:flex-none"
              data-title-acquire-placeholder
            />
          ) : null
        ) : seriesPrimaryIsPlay && playUrl ? (
          <MediaPlayButton
            name={title}
            jellyfinUrl={playUrl}
            nativeAvailable={false}
            onOpenNative={() => {}}
            label="Play in Jellyfin"
            size="lg"
            className="min-h-11 min-w-0 flex-1 md:flex-none"
            data-title-play-jellyfin
          />
        ) : discoverEpisodes && !gated && caps.canDownload ? (
          <Button
            type="button"
            size="lg"
            data-title-primary
            data-action-kind="discover"
            aria-label={`Find episodes, ${title}`}
            aria-busy={discoveryPending || undefined}
            disabled={discoveryPending}
            onClick={() => void refetchExtras()}
            className="relative min-h-11 min-w-0 flex-1 md:min-w-[9rem] md:flex-none"
          >
            <ButtonBody
              pending={discoveryPending}
              icon={<Search aria-hidden />}
            >
              Find episodes
            </ButtonBody>
          </Button>
        ) : null}

        {/* Series: the actions that used to hide in the "..." menu are visible icon buttons. */}
        {payload.isSeries ? (
          <div className="flex shrink-0 items-center gap-2" data-title-series-actions>
            {offerAllSeasons ? (
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                className="size-11 shrink-0"
                data-title-download-all-seasons
                disabled={allSeasonsGrabbing}
                aria-busy={allSeasonsGrabbing || undefined}
                aria-label={`Download all seasons (${realSeasons.length})`}
                title={`Download all seasons (${realSeasons.length})`}
                onClick={() => requestAllSeasonsGrab(realSeasons)}
              >
                {allSeasonsGrabbing ? <Loader2 className="animate-spin" aria-hidden /> : <Layers aria-hidden />}
              </Button>
            ) : null}
            {canGrabActiveSeason && activeSeason != null ? (
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                className="size-11 shrink-0"
                data-title-download-season-to
                aria-label={`Download season ${activeSeason} to a folder`}
                title={`Download season ${activeSeason} to a folder\u2026`}
                onClick={() => manualDownload.open({ season: activeSeason, episode: null })}
              >
                <FolderOpen aria-hidden />
              </Button>
            ) : null}
            {!seriesPrimaryIsPlay && playUrl ? (
              <Button asChild variant="outline" size="icon-lg" className="size-11 shrink-0" data-title-play-jellyfin-menu>
                <a href={playUrl} target="_blank" rel="noopener noreferrer" aria-label="Play in Jellyfin" title="Play in Jellyfin">
                  <ExternalLink aria-hidden />
                </a>
              </Button>
            ) : null}
            {caps.canManage ? libraryControls.iconActions : null}
          </div>
        ) : null}
        {/* ONE Overflow (…) DropdownMenu */}
        {showOverflowMenu && !payload.isSeries ? (
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                ref={menuButtonRef}
                type="button"
                variant="outline"
                size="icon-lg"
                className="size-11 shrink-0"
                aria-label={`More actions for ${title}`}
                data-title-more
              >
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {!payload.isSeries ? (
                <>
                  {offerDownloadAnyway ? (
                    <DropdownMenuItem
                      data-title-download-anyway
                      disabled={downloadStatus === "pending"}
                      onSelect={() =>
                        onAction(downloadAction, DOWNLOAD_KEY, title)
                      }
                    >
                      <Download aria-hidden />
                      Download anyway
                    </DropdownMenuItem>
                  ) : null}
                  {offerManualDownload ? (
                    <DropdownMenuItem
                      data-title-download-to
                      onSelect={() =>
                        manualDownload.open({ season: null, episode: null })
                      }
                    >
                      <FolderOpen aria-hidden />
                      Download to…
                    </DropdownMenuItem>
                  ) : null}
                  {offerMoviePickRelease ? (
                    <DropdownMenuItem
                      data-title-pick-release
                      onSelect={() =>
                        openReleasePicker({
                          workKey: payload.workKey,
                          title,
                          season: null,
                          episode: null,
                          replaceMediaFileId: replacementFileId ?? undefined,
                          onPicked: onLibraryChanged,
                        })
                      }
                    >
                      <Search aria-hidden />
                      {replacementFileId ? "Change source…" : "Pick a release…"}
                    </DropdownMenuItem>
                  ) : null}
                  {canFindSource && findSourceHash ? (
                    <DropdownMenuItem
                      data-title-find-source
                      onSelect={() =>
                        onFindAnother({ hash: findSourceHash, label: title })
                      }
                    >
                      <RefreshCw aria-hidden />
                      {FIND_ANOTHER_SOURCE_LABEL}
                    </DropdownMenuItem>
                  ) : null}
                  {titleLooking ? (
                    <>
                      <DropdownMenuItem
                        data-title-try-now
                        disabled={tryingWanted}
                        onSelect={(event) => {
                          event.preventDefault();
                          void handleTryWantedNow();
                        }}
                      >
                        {tryingWanted ? (
                          <Loader2 className="animate-spin" aria-hidden />
                        ) : (
                          <Search aria-hidden />
                        )}
                        Try searching now
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        data-title-stop-looking
                        variant="destructive"
                        onSelect={() => setConfirmStopWanted(true)}
                      >
                        <Trash2 aria-hidden />
                        Stop looking
                      </DropdownMenuItem>
                    </>
                  ) : null}
                  {canOpenFile && playUrl ? (
                    <DropdownMenuItem
                      data-title-open
                      disabled={openingFile !== null}
                      onSelect={(event) => {
                        event.preventDefault();
                        void openTitleFile("open");
                      }}
                    >
                      {openingFile === "open" ? (
                        <Loader2 className="animate-spin" aria-hidden />
                      ) : (
                        <Play aria-hidden />
                      )}
                      {openingFile === "open" ? "Opening…" : "Open file"}
                    </DropdownMenuItem>
                  ) : null}
                  {canOpenFile ? (
                    <DropdownMenuItem
                      data-title-reveal
                      disabled={openingFile !== null}
                      aria-busy={openingFile === "reveal" || undefined}
                      onSelect={(event) => {
                        event.preventDefault();
                        void openTitleFile("reveal");
                      }}
                    >
                      {openingFile === "reveal" ? (
                        <Loader2 className="animate-spin" aria-hidden />
                      ) : (
                        <FolderOpen aria-hidden />
                      )}
                      {openingFile === "reveal"
                        ? "Showing folder…"
                        : "Show in folder"}
                    </DropdownMenuItem>
                  ) : null}
                </>
              ) : (
                <>
                  {seriesPrimaryIsPlay &&
                  canGrabActiveSeason &&
                  activeSeason != null ? (
                    <DropdownMenuItem
                      data-title-download-season
                      disabled={seriesSeasonGrabDisabled}
                      onSelect={() => requestSeasonGrab(activeSeason)}
                    >
                      <Download aria-hidden />
                      Download season {activeSeason}
                    </DropdownMenuItem>
                  ) : null}
                  {offerAllSeasons ? (
                    <DropdownMenuItem
                      data-title-download-all-seasons
                      disabled={allSeasonsGrabbing}
                      onSelect={() => requestAllSeasonsGrab(realSeasons)}
                    >
                      {allSeasonsGrabbing ? (
                        <Loader2 className="animate-spin" aria-hidden />
                      ) : (
                        <Layers aria-hidden />
                      )}
                      Download all seasons ({realSeasons.length})
                    </DropdownMenuItem>
                  ) : null}
                  {canGrabActiveSeason && activeSeason != null ? (
                    <DropdownMenuItem
                      data-title-download-season-to
                      onSelect={() =>
                        manualDownload.open({
                          season: activeSeason,
                          episode: null,
                        })
                      }
                    >
                      <FolderOpen aria-hidden />
                      Download season {activeSeason} to…
                    </DropdownMenuItem>
                  ) : null}
                  {!seriesPrimaryIsPlay && playUrl ? (
                    <DropdownMenuItem asChild data-title-play-jellyfin-menu>
                      <a
                        href={playUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink aria-hidden />
                        Play in Jellyfin
                      </a>
                    </DropdownMenuItem>
                  ) : null}
                </>
              )}

              {hasActionMenuItems && caps.canManage && libraryControls.hasItems ? (
                <DropdownMenuSeparator />
              ) : null}
              {caps.canManage ? libraryControls.menuItems : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      {caps.canManage ? libraryControls.errorBanner : null}
      {manualDownload.dialog}
      {caps.canManage ? libraryControls.dialogs : null}
      {confirmStopWanted ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !stoppingWanted) setConfirmStopWanted(false);
          }}
          title={`Stop looking for ${wantedTargetName}?`}
          description={wantedRemoveDescription({
            workKey: payload.workKey,
            season: null,
            episode: null,
          })}
          variant="destructive"
          busy={stoppingWanted}
          icon={<Trash2 className="h-3.5 w-3.5" />}
          confirmLabel="Remove"
          onConfirm={() => void handleStopWanted()}
        />
      ) : null}
    </div>
  );
}
