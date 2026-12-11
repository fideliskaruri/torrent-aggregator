import { memo, useRef, useState } from "react";
import { EpisodeStillImage } from "./episode-card-image";
import { Tv } from "lucide-react";
import { canFindAnotherSource } from "@/components/releases/find-another-source";
import { Badge } from "@/components/ui/badge";
import { WatchStateChip, jellyfinEpisodePlayHref } from "./watch-state";
import { ownedAvailability, ownedLabel } from "./owned-state";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { formatRuntimeMinutes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useCapabilities } from "@/lib/capabilities";
import { useFeatures } from "@/lib/features";
import { openMediaFile } from "@/lib/open-download";
import type { WantedAction } from "@/components/wanted/wanted-actions";
import { formatAirDate, isUnaired, type EpisodeRowModel } from "./merge-extras";
import { type TitleAction, type TitleActionStatus } from "./title-actions";
import { EpisodeCardActions } from "./episode-card-actions";
import type { ManualDownloadContext } from "./manual-download-destination";
import { CARD_WIDTH } from "./episode-card-layout";
import { titleDownloadPresentation, titlePlayableMediaFileId } from "./title-download-state";
import { audioCheck, audioCheckLabel } from "@/lib/library/audio-check";

function progressPercent(fraction: number | null | undefined): number {
  if (fraction == null || !Number.isFinite(fraction)) return 0;
  return Math.round(Math.min(1, Math.max(0, fraction)) * 100);
}

function formatEpisodeCode(season: number, episode: number): string {
  return `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
}

function EpisodeCardImpl({
  jellyfinUrl,
  manualDownload,
  onDownloadTo,
  episode,
  gated = false,
  downloadStatus,
  onAction,
  onFindAnother,
  onPickRelease,
  onWantedAction,
  onFilesChanged,
}: {
  jellyfinUrl?: string | null;
  manualDownload?: ManualDownloadContext;
  onDownloadTo?: (season: number, episode: number) => void;
  episode: EpisodeRowModel;
  gated?: boolean;
  downloadStatus: TitleActionStatus;
  onAction: (action: TitleAction, label: string, resolution?: number) => void;
  onFindAnother?: (hash: string, episodeLabel: string, season: number, episode: number, packed: boolean) => void;
  onPickRelease?: (season: number, episode: number, replaceMediaFileId?: string) => void;
  onWantedAction?: (season: number, episode: number, action: WantedAction) => void | Promise<void>;
  onFilesChanged?: () => void;
}) {
  const { canDownload, canSeePaths } = useCapabilities();
  const { openFolder } = useFeatures();
  const transfer = episode.transfer;
  const downloadAction: TitleAction = {
    kind: "get",
    label: "Download",
    season: episode.season,
    episode: episode.episode,
    infoHash: episode.infoHash,
  };
  const presentation = titleDownloadPresentation({
    available: episode.available,
    owned: episode.owned,
    transfer,
    fromPack: episode.fromPack,
    actionStatus: downloadStatus,
  });
  const onDisk = presentation.onDisk;
  const held = presentation.held;
  const ownedText = ownedLabel(episode.owned);
  const audio = onFilesChanged ? audioCheck(episode.owned) : ({ kind: "ok" } as const);
  const audioLabel = audioCheckLabel(audio);
  const audioProblem = audio.kind === "wrong-audio" || audio.kind === "failed";
  const downloadDisplayLabel = presentation.label;
  const canPickRelease =
    transfer != null &&
    ["waiting_english", "waiting_pick", "waiting_sources", "looking"].includes(transfer.state ?? "") &&
    onPickRelease != null;
  const waitingForSeasonList = transfer?.state === "waiting_season_list";
  const downloadCanRun =
    !held &&
    (presentation.state === "download" || presentation.state === "retry");
  const openMediaId = titlePlayableMediaFileId(episode.owned);
  const canOpen = canSeePaths && openFolder && openMediaId != null;
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  const openEpisodeFile = async () => {
    if (!canOpen || !openMediaId || openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    try {
      await openMediaFile(openMediaId, "open");
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  };
  const sourceHash = transfer?.infoHash ?? (held ? episode.infoHash : null);
  const offerFindSource =
    canDownload &&
    onFindAnother != null &&
    sourceHash != null &&
    canFindAnotherSource({
      builtin: true,
      hash: sourceHash,
      pack: episode.fromPack,
      finished: held || (transfer?.progress ?? 0) >= 0.9999,
    });
  const meta = episode.meta;
  const airDate = formatAirDate(meta?.airDate ?? null);
  const unaired = !onDisk && (gated || isUnaired(meta?.airDate ?? null));
  const downloadingProgress =
    transfer?.status === "downloading" ? transfer.progress : null;
  const progressPct = held
    ? 0
    : progressPercent(episode.downloadFraction ?? downloadingProgress);
  const episodeName = meta?.name?.trim() || `Episode ${episode.episode}`;
  const episodeCode = formatEpisodeCode(episode.season, episode.episode);
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const overview = meta?.overview?.trim() || null;
  const overviewClamped = overview != null && overview.length > 90;
  const runtime = formatRuntimeMinutes(meta?.runtimeMin ?? null);
  const metaTail = [airDate, runtime].filter(Boolean).join(" · ");

  const ownedState = episode.owned ? ownedAvailability(episode.owned) : null;
  const available = ownedState ? ownedState.state === "available" : episode.available === true;

  const statusPill = unaired ? (
    <Badge variant="default" data-episode-unaired="true">
      {airDate ? `Airs ${airDate}` : "Not aired yet"}
    </Badge>
  ) : ownedState && ownedState.state !== "available" ? (
    <Badge variant={ownedState.tone === "danger" ? "danger" : "warning"}>
      {ownedState.label}
    </Badge>
  ) : audioLabel ? (
    <Badge variant={audioProblem ? "danger" : "info"} data-episode-audio={audio.kind}>
      {audioLabel}
    </Badge>
  ) : available ? (
    <Badge variant="success">On device</Badge>
  ) : transfer?.status === "downloading" ? (
    <Badge variant="info">
      Downloading{progressPct > 0 ? ` · ${progressPct}%` : ""}
    </Badge>
  ) : canPickRelease || waitingForSeasonList ? (
    <Badge variant="info">{downloadDisplayLabel}</Badge>
  ) : transfer?.status === "failed" ? (
    <Badge variant="danger">{downloadDisplayLabel}</Badge>
  ) : transfer?.status === "queued" ? (
    <Badge variant="warning">{downloadDisplayLabel}</Badge>
  ) : null;

  return (
    <li
      data-episode-row
      data-episode={episode.episode}
      data-availability={ownedState?.state ?? episode.availability ?? "unresolved"}
      className={cn(
        "cv-episode-row group relative border-b border-white/[0.07] py-3.5 px-1 transition-colors hover:bg-white/[0.025]",
        CARD_WIDTH,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <div
          data-episode-still
          className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-md border border-white/[0.07] bg-muted sm:w-28"
        >
          {meta?.stillUrl ? (
            <EpisodeStillImage src={meta.stillUrl} title={episodeName} />
          ) : (
            <span aria-hidden className="absolute inset-0 flex items-center justify-center text-muted-foreground/50">
              <Tv className="size-5" />
            </span>
          )}
          {progressPct > 0 ? (
            <Progress
              data-episode-progress
              value={progressPct}
              aria-hidden
              className="absolute inset-x-0 bottom-0 h-[3px] rounded-none bg-background/60"
              indicatorClassName="bg-info"
            />
          ) : null}
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <strong
            data-episode-name
            title={episodeName}
            className="block truncate text-[14px] font-medium leading-snug text-foreground"
          >
            {episodeName}
          </strong>
          <p className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-muted-foreground">
            <span data-episode-badge className="font-mono tabular-nums text-foreground/80">
              {episodeCode}
            </span>
            {metaTail ? (
              <>
                <span aria-hidden className="text-subtle-foreground">·</span>
                <span className="tabular-nums">{metaTail}</span>
              </>
            ) : null}
          </p>
          {overview ? (
            <div className="flex items-baseline gap-1.5">
              <p
                data-episode-overview
                className={cn(
                  "min-w-0 flex-1 text-[12px] leading-snug text-subtle-foreground",
                  !synopsisOpen && "line-clamp-1",
                )}
              >
                {overview}
              </p>
              {overviewClamped ? (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  data-episode-synopsis-toggle
                  aria-expanded={synopsisOpen}
                  aria-label={synopsisOpen ? `Hide synopsis of ${episodeName}` : `Read synopsis of ${episodeName}`}
                  onClick={() => setSynopsisOpen((open) => !open)}
                  className="h-auto shrink-0 px-0 text-[12px] text-muted-foreground hover:text-foreground"
                >
                  {synopsisOpen ? "Less" : "More"}
                </Button>
              ) : null}
            </div>
          ) : null}
          {statusPill || episode.watchState ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {statusPill}
              <WatchStateChip state={episode.watchState} />
            </div>
          ) : null}
        </div>

        {!unaired ? (
          <EpisodeCardActions
            jellyfinUrl={jellyfinEpisodePlayHref(jellyfinUrl, episode.jellyfinItemId)}
            episode={episode}
            scopeIdentity={manualDownload?.workKey}
            onDownloadTo={onDownloadTo}
            canDownload={canDownload}
            canOpen={canOpen}
            opening={opening}
            openEpisodeFile={openEpisodeFile}
            offerFindSource={offerFindSource}
            sourceHash={sourceHash}
            onFindAnother={onFindAnother}
            wantedPending={
              waitingForSeasonList ||
              ["waiting_english", "waiting_pick", "waiting_sources", "looking"].includes(transfer?.state ?? "")
            }
            onWantedAction={onWantedAction}
            canPickRelease={canPickRelease}
            onPickRelease={onPickRelease}
            ownedText={ownedText}
            downloadDisplayLabel={downloadDisplayLabel}
            downloadAction={downloadAction}
            downloadStatus={downloadStatus}
            downloadCanRun={downloadCanRun}
            transfer={transfer}
            onAction={onAction}
            available={available}
            presentation={presentation}
            audio={audio}
            onFilesChanged={onFilesChanged}
          />
        ) : null}
      </div>
    </li>
  );
}

export type EpisodeCardProps = Parameters<typeof EpisodeCardImpl>[0];

export const EpisodeCard = memo(EpisodeCardImpl);
