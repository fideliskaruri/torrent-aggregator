import { CheckCircle2, Download, FolderOpen, Loader2, MoreHorizontal, Search } from "lucide-react";
import { useState } from "react";
import { MediaPlayButton } from "@/components/tf/media-play-button";
import { Link } from "react-router";
import { TfOpenFileButton } from "@/components/tf/open-file-button";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useManualDownloadDestination } from "./manual-download-destination";
import { cn } from "@/lib/utils";
import { ButtonBody } from "./button-body";
import { LibraryControls } from "./library-controls";
import { OwnedQuality } from "./owned-quality";
import { AudioCheckNotice } from "./audio-check-notice";
import { audioCheck } from "@/lib/library/audio-check";
import { WantedActions } from "@/components/wanted/wanted-actions";
import { FIND_ANOTHER_SOURCE_LABEL } from "@/components/releases/find-another-source";
import { completedSourceMediaFileId } from "@/components/releases/completed-source";
import { openReleasePicker } from "@/components/releases/release-picker-store";
import { DOWNLOAD_KEY } from "./title-actions";
import type { TitleContentViewModel } from "./use-title-content-view-model";

export function TitleHeroActions({ model }: { model: TitleContentViewModel }) {
  const [checkingPlayback, setCheckingPlayback] = useState(false);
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
    titleWantedRow,
    metaYear,
    canFindSource,
    findSourceHash,
    onFindAnother,
    seasons,
    onLibraryChanged,
    titlePending,
  } = model;
  const manualDownload = useManualDownloadDestination(caps.canDownload ? {
    workKey: payload.workKey, title, mediaType: payload.mediaType, year: payload.year,
    format: payload.format, preferredResolution: model.preferredResolution,
    onAccepted: onLibraryChanged,
  } : undefined);
  const offerManualDownload = caps.canDownload && !payload.isSeries && !gated && !ownedFilm &&
    showDownload && downloadCanRun && !downloadControl.opensDownloads;
  const playUrl = payload.jellyfin?.playUrl ?? null;
  const replacementFileId = !payload.isSeries && caps.canDownload && ownedFilm
    ? completedSourceMediaFileId(payload.owned) : null;
  // Once Jellyfin has the title, playing it comes first and getting it again is the quieter choice.
  const getLabel =
    playUrl && !payload.isSeries && downloadControl.intent === "download" ? "Download anyway" : downloadLabel;
  return (
              <div
                className={cn(
                  "mt-4 flex w-full min-w-0 flex-col gap-4 md:mt-5",
                  titlePending || heroExtrasPending ? "min-h-10 max-md:min-h-11" : "empty:hidden",
                )}
                data-title-acquire
              >
                {ownedFilm && payload.owned ? <OwnedQuality variant="title" owned={payload.owned} showRecovery={caps.canManage} /> : null}
                <div className={cn("flex w-full min-w-0 flex-wrap items-center gap-2", !ownedFilm && "max-md:[&>button]:w-full")} data-title-action-row>
                {playUrl || canOpenFile ? <MediaPlayButton name={title} jellyfinUrl={playUrl}
                  nativeAvailable={canOpenFile} nativeBusy={openingFile === "play"}
                  onOpenNative={() => openTitleFile("play")} onCheckingChange={setCheckingPlayback}
                  disabled={openingFile !== null && openingFile !== "play"} label={playUrl ? "Play in Jellyfin" : "Play"}
                  size="lg" className="min-h-11 min-w-0"
                  data-title-play-jellyfin={playUrl ? true : undefined} data-title-play-local={!playUrl ? true : undefined} /> : null}
                {ownedFilm && payload.owned ? (
                  <>
                    {caps.canManage ? (
                      <AudioCheckNotice check={audioCheck(payload.owned)} name={title} onChanged={onLibraryChanged}
                        hideFindAction={replacementFileId != null} />
                    ) : null}
                  </>
                ) : !caps.canDownload ? null : discoverEpisodes && !gated ? (
                  <Button
                    type="button"
                    size="lg"
                    data-title-primary
                    data-action-kind="discover"
                    aria-label={`Find episodes, ${title}`}
                    aria-busy={discoveryPending || undefined}
                    disabled={discoveryPending}
                    onClick={() => void refetchExtras()}
                    className="relative w-full min-w-0 md:w-auto md:min-w-[9rem]"
                  >
                    <ButtonBody pending={discoveryPending} icon={<Search aria-hidden />}>
                      Find episodes
                    </ButtonBody>
                  </Button>
                ) : null}
                {canOpenFile ? (
                  <>
                    {playUrl ? <TfOpenFileButton
                      name={title}
                      busy={openingFile === "open"}
                      disabled={openingFile !== null || checkingPlayback}
                      variant={playUrl ? "secondary" : "default"}
                      size="lg"
                      data-title-open
                      onClick={() => void openTitleFile("open")}
                      className="min-h-11 min-w-0"
                    /> : null}
                    {!ownedFilm ?
                    <Button
                      type="button"
                      size="lg"
                      variant="secondary"
                      data-title-reveal
                      aria-label={`Show ${title} in its folder`}
                      aria-busy={openingFile === "reveal" || undefined}
                      disabled={openingFile !== null}
                      onClick={() => void openTitleFile("reveal")}
                      className="relative w-full min-w-0 md:w-auto"
                    >
                      <ButtonBody pending={openingFile === "reveal"} icon={<FolderOpen aria-hidden />}>
                        Show in folder
                      </ButtonBody>
                    </Button> : null}
                  </>
                ) : showDownload && caps.canDownload && !ownedFilm && downloadControl.opensDownloads ? (
                  <Button
                    asChild
                    size="lg"
                    variant={playUrl ? "secondary" : "default"}
                    className="relative w-full min-w-0 md:w-auto md:min-w-[8rem]"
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
                ) : showDownload && caps.canDownload && !ownedFilm ? (
                  <Button
                    type="button"
                    size="lg"
                    variant={playUrl ? "secondary" : "default"}
                    data-title-download
                    data-action-kind="get"
                    data-transfer-status={titleTransfer?.status}
                    aria-label={`${getLabel}, ${title}`}
                    title={downloadControl.error ?? undefined}
                    aria-busy={downloadStatus === "pending" || undefined}
                    disabled={!downloadCanRun}
                    onClick={() => {
                      onAction(downloadAction, DOWNLOAD_KEY, title);
                    }}
                    className="relative w-full min-w-0 md:w-auto md:min-w-[8rem]"
                  >
                    <ButtonBody
                      pending={downloadStatus === "pending"}
                      icon={titleTransfer?.state === "looking" ? <Search aria-hidden /> : <Download aria-hidden />}
                    >
                      {getLabel}
                    </ButtonBody>
                  </Button>
                ) : null}
                {!payload.isSeries && heroExtrasPending && caps.canDownload && !ownedFilm ? (
                  <div
                    aria-hidden="true"
                    className="h-10 w-full animate-pulse rounded-md bg-muted max-md:min-h-11 pointer-coarse:min-h-11 md:w-32"
                    data-title-acquire-placeholder
                  />
                ) : null}

                {titleLooking ? (
                  <WantedActions
                    target={{ workKey: payload.workKey, season: null, episode: null }}
                    name={metaYear ? `${title} (${metaYear})` : title}
                    pickTitle={title}
                    looking={titleWantedRow?.looking ?? true}
                    onChanged={async () => {
                      await titleWanted.reload();
                      onLibraryChanged();
                    }}
                    size="lg"
                    className="w-full md:w-auto"
                  />
                ) : null}

                {canFindSource && findSourceHash ? (
                  <Button
                    type="button"
                    size="lg"
                    variant="outline"
                    data-title-find-source
                    aria-label={`${FIND_ANOTHER_SOURCE_LABEL} for ${title}`}
                    onClick={() => onFindAnother({ hash: findSourceHash, label: title })}
                    className="relative w-full min-w-0 md:w-auto"
                  >
                    <Search aria-hidden />
                    {FIND_ANOTHER_SOURCE_LABEL}
                  </Button>
                ) : null}

                {offerManualDownload ? <span className="inline-flex shrink-0">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="icon-lg"
                      className="size-11" aria-label={`Download options for ${title}`} data-title-download-options>
                      <MoreHorizontal aria-hidden />
                    </Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem data-title-download-to onSelect={() => manualDownload.open({ season: null, episode: null })}>
                        <FolderOpen aria-hidden />Download to…
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span> : null}
                {caps.canManage ? (
                  <LibraryControls
                    key={payload.workKey}
                    workKey={payload.workKey}
                    library={payload.library}
                    isSeries={payload.isSeries}
                    gated={gated}
                    settled={filmAvailabilitySettled}
                    seasons={seasons.map((s) => s.season)}
                    releaseDate={payload.releaseDate}
                    title={title}
                    onChanged={onLibraryChanged}
                    ownedShown={Boolean(ownedFilm) || seasons.some((s) => (s.downloadedEpisodes ?? 0) > 0)}
                    compactMenu={Boolean(ownedFilm)}
                    menuItems={canOpenFile || replacementFileId ? <>
                    {canOpenFile ? <DropdownMenuItem disabled={openingFile !== null}
                      data-title-reveal onSelect={(event) => { event.preventDefault(); void openTitleFile("reveal"); }}
                      aria-busy={openingFile === "reveal"}>
                      {openingFile === "reveal" ? <Loader2 className="animate-spin" aria-hidden /> : <FolderOpen aria-hidden />}
                      {openingFile === "reveal" ? "Showing folder…" : "Show in folder"}
                    </DropdownMenuItem> : null}
                    {replacementFileId ? <DropdownMenuItem data-title-change-source
                      onSelect={() => openReleasePicker({ workKey: payload.workKey, title,
                        replaceMediaFileId: replacementFileId, onPicked: onLibraryChanged })}>
                      <Search aria-hidden />Change source…
                    </DropdownMenuItem> : null}
                    </> : null}
                  />
                ) : null}
                </div>
                {manualDownload.dialog}
              </div>
  );
}
