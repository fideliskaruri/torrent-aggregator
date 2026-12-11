import { openMediaFile,type OpenDownloadMode } from "@/lib/open-download";
import { useRef } from "react";
import { browseReleaseGate } from "@/lib/browse/release-status";
import { extrasRequestPending } from "./episode-list-state";
import { libraryHint } from "./library-hint";
import { isUnaired, mergeEpisodes, mergeSeasons } from "./merge-extras";
import { ownedLabel } from "./owned-state";
import { useWantedRows } from "@/components/wanted/wanted-actions";
import { formatReleaseDate,releaseYear } from "./title-hero-meta";
import { DOWNLOAD_KEY,needsEpisodeDiscovery,shouldRunTitleAction,type TitleAction } from "./title-actions";
import { canFindAnotherSource } from "@/components/releases/find-another-source";
import { isTitleOnDisk, titleDownloadPresentation, titlePlayableMediaFileId } from "./title-download-state";

import { useTitleContentState } from "./use-title-content-state";

export function useTitleContentViewModel(state: ReturnType<typeof useTitleContentState>) {
  const openingRef = useRef(false);
  const {
    payload, extras, progress, extrasLoading, extrasRefreshing, extrasFetching, extrasError, extrasSettled, extrasSeason, season,
    refreshing, statusFor, seasonStatusFor, caps, openFolder, openingFile, setOpeningFile, title, titlePending,
  } = state;
  const backdrop = payload.backdropUrl;
  const releaseGate = browseReleaseGate({
    releaseDate: payload.releaseDate ?? extras?.releaseDate ?? null,
    mediaType: payload.isSeries ? "series" : "movie",
    inTheatricalWindow: extras?.inTheatricalWindow ?? false,
    nextHomeReleaseAt: extras?.nextHomeReleaseAt ?? null,
    year: payload.year,
  });
  const gated = releaseGate.gated;
  const seasons = mergeSeasons(
    payload.seasons,
    extras?.seasons ?? [],
    progress?.seasonTransfers,
  );
  const activeSeason = season ?? payload.season ?? seasons[0]?.season ?? null;
  const onKnownSeason = activeSeason === payload.season;
  const extrasDescribeActiveSeason =
    !payload.isSeries ||
    activeSeason == null ||
    (extras != null && extras.season === activeSeason);
  const episodeExtras = extrasDescribeActiveSeason ? extras : null;
  const { rows, allRows, truncated } = mergeEpisodes({
    season: activeSeason,
    episodes: onKnownSeason ? payload.episodes : [],
    meta: episodeExtras?.episodes ?? [],
    metaSeason: episodeExtras?.season ?? null,
    transfers: progress?.episodeTransfers,
    truncated: onKnownSeason && payload.episodesTruncated,
  });

  const seasonCount = extras?.seasonCount ?? null;
  const similar = extras?.moreLikeThis ?? [];
  const relatedRails = extras?.relatedRails ?? [];
  const extrasPending = extrasRequestPending({
    activeSeason,
    requestedSeason: extrasSeason,
    extrasDescribeActiveSeason,
    extrasLoading,
    extrasRefreshing,
    extrasSettled,
  });
  // Only offer "Find episodes" when the series genuinely has no known seasons/episodes
  // after initial settlement — never during a season switch when rows temporarily clear.
  const discoverEpisodes =
    seasons.length === 0 &&
    !extrasPending &&
    !refreshing &&
    needsEpisodeDiscovery({
      ...payload,
      seasons,
      season: activeSeason,
      episodes: rows,
    });
  const discoveryPending = discoverEpisodes && (extrasLoading || extrasRefreshing);
  const hasUpcomingEpisode =
    payload.isSeries && rows.some((ep) => isUnaired(ep.meta?.airDate ?? null));
  const activeSeasonFullyOwned =
    payload.isSeries &&
    rows.length > 0 &&
    rows.every((ep) =>
      isTitleOnDisk({
        available: ep.available,
        owned: ep.owned,
        transfer: ep.transfer,
      }),
    );
  const episodeListLoading =
    payload.isSeries &&
    rows.length === 0 &&
    (extrasPending ||
      (refreshing && season != null && season !== payload.season));
  const episodeListState =
    extrasError && rows.length === 0
      ? ({ status: "error", message: extrasError } as const)
      : episodeListLoading
        ? ({ status: "loading" } as const)
        : ({ status: "ready" } as const);
  const activeSeasonGrabStatus =
    activeSeason != null ? seasonStatusFor(activeSeason) : ({ status: "idle" } as const);
  const metaScore =
    payload.rating != null
      ? {
          rating: payload.rating,
          source: payload.ratingSource ?? null,
          voteCount:
            (payload.ratingSource ?? "tmdb") === (extras?.ratingSource ?? "tmdb")
              ? (extras?.voteCount ?? null)
              : null,
        }
      : {
          rating: extras?.rating ?? null,
          source: extras?.ratingSource ?? null,
          voteCount: extras?.voteCount ?? null,
        };
  const releaseDate = payload.releaseDate ?? extras?.releaseDate ?? null;
  const metaYear = payload.year ?? releaseYear(releaseDate);
  const genres = extras?.genres ?? [];
  const heroExtrasPending = extras == null && !extrasError && (extrasLoading || !extrasSettled);
  const metaListPresent = Boolean(
    extras?.originalLanguage ||
      formatReleaseDate(releaseDate) ||
      extras?.certification ||
      (!payload.isSeries && (extras?.directors?.length || extras?.cast?.length)),
  );
  const showDownload = !payload.isSeries && !gated && !heroExtrasPending;
  const titleTransfer = progress?.transfer ?? payload.transfer;
  const titlePresentation = titleDownloadPresentation({
    available: payload.owned != null,
    owned: payload.owned,
    transfer: titleTransfer,
    actionStatus: statusFor(DOWNLOAD_KEY),
  });
  const ownedFilm = payload.isSeries || !titlePresentation.onDisk
    ? null
    : ownedLabel(payload.owned) ?? "In your library";
  const downloadAction: TitleAction = {
    kind: "get",
    label: "Download",
    season: null,
    episode: null,
    infoHash: payload.infoHash,
  };
  const downloadStatus = statusFor(DOWNLOAD_KEY);
  const activeTransfer = titleTransfer != null && titleTransfer.status !== "failed";
  const downloadControl = {
    intent: activeTransfer
      ? "status" as const
      : titleTransfer?.status === "failed" || downloadStatus === "error"
        ? "retry" as const
        : "download" as const,
    label: titlePresentation.label,
    canRun: !activeTransfer && shouldRunTitleAction(downloadStatus),
    opensDownloads:
      activeTransfer &&
      caps.canSeeTransfers &&
      titleTransfer.state !== "looking" &&
      titleTransfer.state !== "waiting_english" &&
      titleTransfer.state !== "waiting_season_list" &&
      titleTransfer.state !== "waiting_sources" &&
      titleTransfer.state !== "waiting_pick",
    error: titleTransfer?.status === "failed" ? titleTransfer.error : null,
  };
  const downloadLabel = downloadControl.label;
  const titleLooking =
    showDownload &&
    caps.canManage &&
    (titleTransfer?.state === "looking" ||
      titleTransfer?.state === "waiting_english" ||
      titleTransfer?.state === "waiting_sources" ||
      titleTransfer?.state === "waiting_pick");
  const titleWanted = useWantedRows(titleLooking);
  const titleWantedRow = titleLooking
    ? titleWanted.rows.find((r) => r.workKey === payload.workKey && r.season == null) ?? null
    : null;
  const downloadCanRun = downloadControl.canRun && !gated;
   const openMediaId = !payload.isSeries ? titlePlayableMediaFileId(payload.owned) : null;
   const canOpenFile = !payload.isSeries && caps.canSeePaths && openFolder && openMediaId != null;
  const findSourceHash = showDownload && caps.canDownload ? (titleTransfer?.infoHash ?? null) : null;
  const canFindSource =
    findSourceHash != null &&
    canFindAnotherSource({
      builtin: true,
      hash: findSourceHash,
      pack: false,
      finished: titleTransfer?.status === "downloaded" || (titleTransfer?.progress ?? 0) >= 0.9999,
    });
  const openTitleFile = async (mode: OpenDownloadMode | "play") => {
     if (!canOpenFile || !openMediaId || openingRef.current) return;
    openingRef.current = true;
    setOpeningFile(mode);
    try {
      const fileMode = mode === "play" ? "open" : mode;
       await openMediaFile(openMediaId, fileMode);
    } finally {
      openingRef.current = false;
      setOpeningFile(null);
    }
  };

  const hint = libraryHint({ known: payload.known, gated, caps });
  // Recommendations are per-title, not per-season: only show loading skeleton before the
  // first extras payload arrives, never when switching seasons.
  const similarLoading = extras == null && extrasFetching && !extrasError;
  const similarError = extrasError ?? extras?.moreLikeThisError?.message ?? null;
  const nothingBelowHero = false;


  return {
    payload,
    extras,
    title,
    backdrop,
    releaseGate,
    gated,
    seasons,
    season,
    activeSeason,
    seasonCount,
    rows,
    allRows,
    truncated,
    discoverEpisodes,
    discoveryPending,
    hasUpcomingEpisode,
    activeSeasonFullyOwned,
    activeSeasonGrabStatus,
    metaScore,
    releaseDate,
    metaYear,
    genres,
    heroExtrasPending,
    filmAvailabilitySettled: !heroExtrasPending,
    metaListPresent,
    showDownload,
    ownedFilm,
    downloadAction,
    downloadStatus,
    titleTransfer,
    downloadControl,
    downloadLabel,
    titleLooking,
    titleWanted,
    titleWantedRow,
    downloadCanRun,
    canOpenFile,
    openingFile,
    findSourceHash,
    canFindSource,
    openTitleFile,
    hint,
    similar,
    similarLoading,
  relatedRails,
    similarError,
    similarStale: extras?.moreLikeThisStale,
    similarSupported: extras?.moreLikeThisSupported,
    similarComplete: extras?.moreLikeThisComplete,
    nothingBelowHero,
    titlePending,
    caps,
    statusFor,
    seasonStatusFor,
    onSeasonChange: state.onSeasonChange,
    requestSeasonGrab: state.requestSeasonGrab,
    requestAllSeasonsGrab: state.requestAllSeasonsGrab,
    allSeasonsGrabbing: state.allSeasonsGrabbing,
    handleEpisodeListAction: state.handleEpisodeListAction,
    onAction: state.handleDownloadAction,
    handleDownloadAction: state.handleDownloadAction,
    handleFindEpisodeSource: state.handleFindEpisodeSource,
    handlePickEpisodeRelease: state.handlePickEpisodeRelease,
    handleWantedAction: state.handleWantedAction,
    removingEpisode: state.removingEpisode,
    setRemovingEpisode: state.setRemovingEpisode,
    episodeName: state.episodeName,
    workKey: state.workKey,
    removingBusy: state.removingBusy,
    confirmRemoveEpisode: state.confirmRemoveEpisode,
    refreshing,
    refetchExtras: state.refetchExtras,
    onLibraryChanged: state.onLibraryChanged,
    onFindAnother: state.onFindAnother,
    qualityPickerOpen: state.qualityPickerOpen,
    closeDownloadQuality: state.closeDownloadQuality,
    confirmDownloadQuality: state.confirmDownloadQuality,
    preferredResolution: state.preferredResolution,
    alwaysPreferred: state.alwaysPreferred,
    setAlwaysPreferred: state.setAlwaysPreferred,
    episodeListState,
  };
}

export type TitleContentViewModel = ReturnType<typeof useTitleContentViewModel>;
