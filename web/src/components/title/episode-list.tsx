import { Download, FolderOpen, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { episodeWindow } from "./episode-window";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useManualDownloadDestination, type ManualDownloadContext } from "./manual-download-destination";
import { Button } from "@/components/ui/button";
import { SeasonSwitcher } from "@/components/tf/season-switcher";
import { useCapabilities } from "@/lib/capabilities";
import type { WantedAction } from "@/components/wanted/wanted-actions";
import { type EpisodeRowModel } from "./merge-extras";
import { episodeListView,episodeSeasonCountLabel,type EpisodeListLoadState } from "./episode-list-state";
import { type TitleAction,type TitleActionStatus } from "./title-actions";
import { canOfferSeasonGrab,type SeasonGrabStatus,} from "./season-grab-state";
import { isTitleOnDisk } from "./title-download-state";
import type { TitleSeason } from "./types";

import { ButtonBody } from "./button-body";
import { EpisodeStrip } from "./episode-strip";
export { episodeIntentKey } from "./episode-key";

export interface EpisodeListProps {
  jellyfinUrl?: string | null;
  manualDownload?: ManualDownloadContext;
  onRetry?: () => void;
  seasons: TitleSeason[];
  season: number | null;
  episodes: EpisodeRowModel[];
    episodeTotal?: number;
  truncated: boolean;
  loadState: EpisodeListLoadState;
    busy: boolean;
  statusFor: (key: string) => TitleActionStatus;
  seasonGrabStatus: SeasonGrabStatus;
    gated?: boolean;
  onSeasonChange: (season: number) => void;
  onSeasonGrab: (season: number) => void;
  onAction: (action: TitleAction, label: string, resolution?: number) => void;
    onFindAnother?: (hash: string, episodeLabel: string, season: number, episode: number, packed: boolean) => void;
    onPickRelease?: (season: number, episode: number, replaceMediaFileId?: string) => void;
    onWantedAction?: (season: number, episode: number, action: WantedAction) => void | Promise<void>;
    /** Set when the viewer may manage files; enables the audio-check actions. */
    onFilesChanged?: () => void;
}

export function EpisodeList({
  jellyfinUrl,
  manualDownload,
  onRetry,
  seasons,
  season,
  episodes,
  episodeTotal,
  truncated,
  loadState,
  busy,
  statusFor,
  seasonGrabStatus,
  gated = false,
  onSeasonChange,
  onSeasonGrab,
  onAction,
  onFindAnother,
  onPickRelease,
  onWantedAction,
  onFilesChanged,
}: EpisodeListProps) {
  const { canDownload } = useCapabilities();
  const manual = useManualDownloadDestination(canDownload ? manualDownload : undefined);
  const [range, setRange] = useState({ season, page: 0 });
  const window = episodeWindow(episodes, range.season === season ? range.page : 0);

  const view = episodeListView(loadState, episodes.length);
  const showSeasonGrab = !gated && canOfferSeasonGrab(season);
  const seasonDownloadCanRun =
    showSeasonGrab && seasonGrabStatus.status !== "pending" && seasonGrabStatus.status !== "done";
  const totalEpisodes = Math.max(episodeTotal ?? 0, episodes.length);
  const ownedCount = episodes.filter((ep) =>
    isTitleOnDisk({
      available: ep.available,
      owned: ep.owned,
      transfer: ep.transfer,
    }),
  ).length;
  const seasonMeta = season != null ? seasons.find((s) => s.season === season) : null;
  const effectiveOwned = Math.max(ownedCount, seasonMeta?.downloadedEpisodes ?? 0);
  const ownedPct =
    totalEpisodes > 0
      ? Math.min(100, Math.round((effectiveOwned / totalEpisodes) * 100))
      : 0;
  const seasonCountLabel =
    season != null
      ? totalEpisodes > 0 && loadState.status === "ready"
        ? `${effectiveOwned} / ${totalEpisodes} owned`
        : episodeSeasonCountLabel(totalEpisodes, loadState, season)
      : null;


  return (
    <section aria-labelledby="title-episodes-heading" data-title-episodes>
      {seasons.length > 1 || showSeasonGrab || season != null ? (
        <div
          data-season-toolbar
          className="sticky top-[calc(var(--header-h)+var(--mobile-tabs-h))] z-20 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 bg-background py-2 sm:flex sm:flex-wrap md:top-[var(--header-h)]"
        >
          <h2 id="title-episodes-heading" className="text-title min-w-0 sm:w-auto">
            Episodes
          </h2>
          <div className="col-span-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 sm:col-auto sm:row-auto">
            {seasons.length > 1 ? (
              <SeasonSwitcher
                variant="select"
                options={seasons.map((s) => ({
                  value: String(s.season),
                  label: `Season ${s.season}`,
                  attrs: { "data-season-option": s.season },
                }))}
                value={season != null ? String(season) : null}
                onValueChange={(value) => {
                  const next = Number(value);
                  if (Number.isFinite(next)) onSeasonChange(next);
                }}
                align="start"
                triggerAttrs={{ "data-season-select": "" }}
                triggerClassName="min-w-0 shrink-0 bg-card font-medium dark:bg-card"
              />
            ) : season != null ? (
              <span
                data-season-label
                className="text-[13px] font-medium text-foreground"
              >
                Season {season}
              </span>
            ) : null}

            {window.ranges.length > 1 ? <Select value={String(window.page)}
              onValueChange={value => setRange({ season, page: Number(value) })}>
              <SelectTrigger aria-label="Episode range" data-episode-range className="min-h-11 w-auto shrink-0 bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                {window.ranges.map(option => <SelectItem key={option.value} value={option.value}
                  className="min-h-11" data-episode-range-option={option.value}>{option.label}</SelectItem>)}
              </SelectContent>
            </Select> : null}

            {seasonCountLabel ? (
              <div className="flex items-center gap-2">
                <p
                  data-season-count
                  className="text-[12px] tabular-nums text-subtle-foreground"
                >
                  {seasonCountLabel}
                </p>
                {totalEpisodes > 0 && loadState.status === "ready" && effectiveOwned > 0 ? (
                  <Progress
                    value={ownedPct}
                    aria-label={`Season ${season ?? ""} progress: ${effectiveOwned} of ${totalEpisodes} owned`}
                    className="h-1.5 w-16 bg-muted"
                    indicatorClassName="bg-brand"
                  />
                ) : null}
              </div>
            ) : null}

          </div>

          {showSeasonGrab && canDownload && season != null ? (
            <div className="col-start-2 row-start-1 ml-auto flex items-center justify-end sm:col-auto sm:row-auto sm:w-auto">
              <Button
                type="button"
                size="sm"
                data-season-grab
                data-action="download"
                aria-busy={seasonGrabStatus.status === "pending" || undefined}
                disabled={!seasonDownloadCanRun}
                onClick={() => {
                  if (season != null) onSeasonGrab(season);
                }}
                className="relative min-h-[44px] w-auto lg:min-h-0"
              >
                <ButtonBody
                  pending={seasonGrabStatus.status === "pending"}
                  icon={<Download aria-hidden />}
                >
                  Download season
                </ButtonBody>
              </Button>
              {manualDownload && seasonDownloadCanRun ? <DropdownMenu>
                <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="icon-lg"
                  className="ml-2 size-11" aria-label={`Download options for season ${season}`} data-season-download-options>
                  <MoreHorizontal aria-hidden />
                </Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem data-season-download-to onSelect={() => manual.open({ season, episode: null })}>
                    <FolderOpen aria-hidden />Download season to…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu> : null}
            </div>
          ) : null}

        </div>
      ) : (
        <h2 id="title-episodes-heading" className="text-title">Episodes</h2>
      )}

      {loadState.status === "error" && episodes.length > 0 ? <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <span>Could not refresh this season&apos;s episodes. {loadState.message}</span>
        {onRetry ? <Button type="button" variant="outline" className="min-h-11" onClick={onRetry}>Try again</Button> : null}
      </div> : null}
      <EpisodeStrip
        jellyfinUrl={jellyfinUrl}
        manualDownload={manualDownload}
        onDownloadTo={manualDownload && canDownload ? (targetSeason, episode) => manual.open({ season: targetSeason, episode }) : undefined}
        onRetry={onRetry}
        episodes={window.rows}
        truncated={truncated}
        view={view}
        busy={busy}
        season={season}
        statusFor={statusFor}
        gated={gated}
        onAction={onAction}
        onFindAnother={onFindAnother}
        onPickRelease={onPickRelease}
        onWantedAction={onWantedAction}
        onFilesChanged={onFilesChanged}
      />
      {manual.dialog}
    </section>
  );
}
