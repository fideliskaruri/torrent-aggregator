import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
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
          <ul
            data-episode-strip
            className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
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
          </ul>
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
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
        aria-label={label}
      >
        {Array.from({ length: count }, (_, i) => (
          <li
            key={i}
            className={cn(
              "surface flex min-h-[96px] overflow-hidden p-0 sm:block sm:min-h-0",
              CARD_WIDTH,
            )}
            data-episode-skeleton
          >
            <Skeleton className="h-24 w-16 shrink-0 rounded-none sm:aspect-video sm:h-auto sm:w-full" />
            <span className="min-w-0 flex-1 p-3 sm:block">
              <Skeleton className="h-3.5 w-3/4 rounded" />
              <Skeleton className="mt-2 h-2.5 w-full rounded" />
              <Skeleton className="mt-1.5 h-2.5 w-2/3 rounded" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
