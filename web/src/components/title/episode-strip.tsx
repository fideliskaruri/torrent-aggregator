import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { RailStrip } from "@/components/browse/rail";
import type { WantedAction } from "@/components/wanted/wanted-actions";
import { type EpisodeRowModel } from "./merge-extras";
import { EMPTY_EPISODES_COPY, type EpisodeListView } from "./episode-list-state";
import { type TitleAction, type TitleActionStatus } from "./title-actions";
import { EpisodeCard } from "./episode-card";
import type { ManualDownloadContext } from "./manual-download-destination";
import { episodeIntentKey } from "./episode-key";
import { CARD_WIDTH } from "./episode-card-layout";

export function EpisodeStrip({
  jellyfinUrl,
  manualDownload,
  onDownloadTo,
  onRetry,
  episodes,
  truncated,
  view,
  busy,
  season,
  statusFor,
  gated,
  onAction,
  onFindAnother,
  onPickRelease,
  onWantedAction,
  onFilesChanged,
}: {
  jellyfinUrl?: string | null;
  manualDownload?: ManualDownloadContext;
  onDownloadTo?: (season: number, episode: number) => void;
  onRetry?: () => void;
  episodes: EpisodeRowModel[];
  truncated: boolean;
  view: EpisodeListView;
  busy: boolean;
  season: number | null;
  statusFor: (key: string) => TitleActionStatus;
  gated: boolean;
  onAction: (action: TitleAction, label: string, resolution?: number) => void;
  onFindAnother?: (
    hash: string,
    episodeLabel: string,
    season: number,
    episode: number,
    packed: boolean,
  ) => void;
  onPickRelease?: (
    season: number,
    episode: number,
    replaceMediaFileId?: string,
  ) => void;
  onWantedAction?: (
    season: number,
    episode: number,
    action: WantedAction,
  ) => void | Promise<void>;
  onFilesChanged?: () => void;
}) {
  return (
    <>
      {busy || view.kind === "loading" ? (
        <EpisodeSkeletonGrid
          count={
            view.kind === "loading"
              ? Math.max(view.skeletonRows, 6)
              : Math.max(episodes.length, 6)
          }
          label={
            season != null
              ? `Loading season ${season} episodes…`
              : "Loading episodes…"
          }
        />
      ) : view.kind === "error" ? (
        <div
          role="alert"
          className="surface mt-3 px-4 py-6 text-[13px] leading-relaxed text-subtle-foreground"
        >
          Could not load this season&apos;s episodes. {view.message}
          {onRetry ? (
            <Button
              type="button"
              variant="outline"
              className="ml-3 min-h-11"
              onClick={onRetry}
            >
              Try again
            </Button>
          ) : null}
        </div>
      ) : view.kind === "empty" ? (
        <p className="surface mt-3 px-4 py-6 text-[13px] leading-relaxed text-subtle-foreground">
          {EMPTY_EPISODES_COPY}
        </p>
      ) : (
        <>
          <RailStrip id="episodes" title={<span className="sr-only">Episodes</span>} itemCount={episodes.length}
            className="py-0 sm:py-0">
            {episodes.map((episode) => (
              <EpisodeCard
                jellyfinUrl={jellyfinUrl}
                manualDownload={manualDownload}
                onDownloadTo={onDownloadTo}
                key={episode.episode}
                episode={episode}
                gated={gated}
                downloadStatus={statusFor(
                  episodeIntentKey(episode.season, episode.episode),
                )}
                onAction={onAction}
                onFindAnother={onFindAnother}
                onPickRelease={onPickRelease}
                onWantedAction={onWantedAction}
                onFilesChanged={onFilesChanged}
              />
            ))}
          </RailStrip>
          {truncated ? (
            <p className="mt-2 text-[12px] text-subtle-foreground">
              Some episodes could not be loaded.
              {onRetry ? (
                <Button variant="link" className="min-h-11" onClick={onRetry}>
                  Try again
                </Button>
              ) : null}
            </p>
          ) : null}
        </>
      )}
    </>
  );
}

function EpisodeSkeletonGrid({
  count,
  label,
}: {
  count: number;
  label: string;
}) {
  return (
    <div
      className="mt-3"
      data-episode-skeletons
      aria-busy="true"
      aria-label={label}
    >
      <ul
        className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 xl:grid-cols-3"
        aria-label={label}
      >
        {Array.from({ length: count }, (_, i) => (
          <li key={i} className={cn("flex flex-col gap-2.5", CARD_WIDTH)} data-episode-skeleton>
            <Skeleton className="aspect-video w-full rounded-xl" />
            <span className="space-y-2 px-0.5">
              <Skeleton className="h-4 w-3/4 rounded" />
              <Skeleton className="h-3 w-1/2 rounded" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
