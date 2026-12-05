import { PosterImage } from "@/components/browse/poster-image";
import { posterTint } from "@/components/browse/poster";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { isSeriesMediaType } from "@/lib/metadata/media-type";
import type { TitleDetailProps } from "./title-props";

export interface TitlePreviewState {
  title: string;
  year?: number | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  mediaType?: string | null;
  format?: string | null;
  isSeries?: boolean;
  overview?: string | null;
}

export function titleRouteState(preview: TitlePreviewState): { preview: TitlePreviewState } {
  return { preview };
}

export function readTitlePreviewState(state: unknown): TitlePreviewState | null {
  if (!state || typeof state !== "object") return null;
  const candidate = (state as { preview?: unknown }).preview;
  if (!candidate || typeof candidate !== "object") return null;
  const raw = candidate as Record<string, unknown>;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) return null;
  return {
    title,
    year: typeof raw.year === "number" && Number.isFinite(raw.year) ? raw.year : null,
    posterUrl: typeof raw.posterUrl === "string" && raw.posterUrl ? raw.posterUrl : null,
    backdropUrl: typeof raw.backdropUrl === "string" && raw.backdropUrl ? raw.backdropUrl : null,
    mediaType: typeof raw.mediaType === "string" ? raw.mediaType : null,
    format: typeof raw.format === "string" ? raw.format : null,
    isSeries: typeof raw.isSeries === "boolean" ? raw.isSeries : undefined,
    overview: typeof raw.overview === "string" && raw.overview.trim() ? raw.overview.trim() : null,
  };
}

function previewIsSeries(preview: TitlePreviewState, props: TitleDetailProps): boolean {
  if (typeof preview.isSeries === "boolean") return preview.isSeries;
  if (props.seriesHint === "1") return true;
  const type = (preview.mediaType ?? props.mediaType ?? "").trim().toLowerCase();
  if (type === "movie" || type === "movies" || type === "film" || type === "films") return false;
  if (isSeriesMediaType(type)) return true;
  const format = (preview.format ?? props.format ?? "").trim().toLowerCase();
  if (format === "movie") return false;
  return false;
}

function previewTypeLabel(preview: TitlePreviewState, isSeries: boolean): string {
  const type = (preview.mediaType ?? "").trim().toLowerCase();
  if (type === "anime") return "Anime";
  return isSeries ? "Series" : "Movie";
}

/**
 * Frame-0 hero rendered from React Router `location.state.preview` while
 * `/api/title/{workKey}` and `/extras` finish streaming in. Matches the real
 * `TitleHero` grid geometry so the handoff has zero layout jump.
 */
export function TitlePreviewHero({
  preview,
  props,
}: {
  preview: TitlePreviewState;
  props: TitleDetailProps;
}) {
  const isSeries = previewIsSeries(preview, props);
  const year = preview.year ?? props.year ?? null;
  const backdrop = preview.backdropUrl ?? preview.posterUrl ?? null;
  const typeLabel = previewTypeLabel(preview, isSeries);

  return (
    <article
      aria-labelledby="title-heading"
      aria-busy="true"
      data-title-preview
      className="flex min-w-0 grow flex-col"
    >
      <header
        data-title-hero
        className="relative isolate flex flex-col justify-end overflow-hidden border-b border-border bg-card"
      >
        <div
          className="absolute inset-0 z-0"
          style={{ background: posterTint(preview.title) }}
        >
          {backdrop ? (
            <PosterImage
              src={backdrop}
              title={preview.title}
              sizes="100vw"
              priority
              variant="plain"
              className="scale-[1.06] object-cover object-[center_22%] blur-[1px]"
            />
          ) : null}
        </div>
        <div aria-hidden className="absolute inset-0 z-0 bg-background/20" />
        <div
          aria-hidden
          className="absolute inset-0 z-0 bg-[linear-gradient(to_top,var(--bg)_0%,color-mix(in_srgb,var(--bg)_70%,transparent)_22%,color-mix(in_srgb,var(--bg)_20%,transparent)_50%,transparent_75%)]"
        />
        <div
          aria-hidden
          className="absolute inset-0 z-0 bg-[linear-gradient(to_right,color-mix(in_srgb,var(--bg)_92%,transparent)_0%,color-mix(in_srgb,var(--bg)_65%,transparent)_40%,transparent_70%)]"
        />

        <div className="container-app relative z-10">
          <div className="grid grid-cols-1 items-start gap-x-4 gap-y-5 py-5 sm:py-6 md:grid-cols-[168px_minmax(0,40rem)] md:gap-x-6 md:pt-6 md:pb-10 lg:grid-cols-[196px_minmax(0,44rem)]">
            <div className="w-[104px] shrink-0 self-start sm:w-[120px] md:row-span-2 md:w-[168px] lg:w-[196px]">
              <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-border bg-muted shadow-md">
                <PosterImage
                  src={preview.posterUrl ?? null}
                  title={preview.title}
                  sizes="(min-width: 1024px) 196px, (min-width: 768px) 168px, (min-width: 640px) 120px, 104px"
                  priority
                />
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <h1
                id="title-heading"
                title={preview.title}
                className="break-words text-[clamp(1.75rem,7vw,2.25rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-foreground md:text-display"
              >
                {preview.title}
              </h1>

              <div className="mt-3 flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-2 text-[13px] text-muted-foreground">
                <Badge variant="outline" className="text-[12px] text-muted-foreground">
                  {typeLabel}
                </Badge>
                {year ? <span className="tabular-nums">{year}</span> : null}
              </div>

              <div className="mt-4 flex flex-nowrap items-center gap-2 md:mt-5" aria-hidden="true">
                <Skeleton className="h-11 flex-1 rounded-lg md:w-40 md:flex-none" />
                <Skeleton className="size-11 shrink-0 rounded-lg" />
              </div>
            </div>

            <div className="min-w-0 flex flex-col gap-4 md:col-start-2 md:flex-row md:gap-6">
              {preview.overview ? (
                <p className="min-w-0 flex-1 line-clamp-3 text-[13px] leading-relaxed text-muted-foreground md:max-w-2xl">
                  {preview.overview}
                </p>
              ) : (
                <div className="min-w-0 flex-1 space-y-2 md:max-w-2xl" aria-hidden="true">
                  <Skeleton className="h-3.5 w-full rounded" />
                  <Skeleton className="h-3.5 w-11/12 rounded" />
                  <Skeleton className="h-3.5 w-3/4 rounded" />
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {isSeries ? (
        <div className="container-app py-6 md:py-8" aria-hidden="true">
          <div className="flex items-center gap-3">
            <Skeleton className="h-6 w-24 rounded" />
            <Skeleton className="h-9 w-28 rounded-md" />
          </div>
          <div className="mt-3 grid grid-cols-1 border-t border-white/[0.07] md:grid-cols-2 md:gap-x-7">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center gap-3 border-b border-white/[0.07] py-3.5 px-1">
                <Skeleton className="aspect-video w-24 shrink-0 rounded-md sm:w-28" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-3/4 rounded" />
                  <Skeleton className="h-3 w-1/2 rounded" />
                </div>
                <Skeleton className="size-9 shrink-0 rounded-lg" />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="container-app space-y-6 py-6 md:py-8" aria-hidden="true">
          <Skeleton className="h-5 w-32 rounded" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="aspect-[2/3] w-full rounded-lg" />
                <Skeleton className="h-3 w-3/4 rounded" />
              </div>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}
