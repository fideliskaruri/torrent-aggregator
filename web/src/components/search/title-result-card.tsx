import type { ReactNode } from "react";
import { Link } from "react-router";
import type { TitleResult } from "./group-titles";
import { cn } from "@/lib/utils";
import { PosterImage } from "@/components/browse/poster-image";
import { ReleaseGateChip } from "@/components/browse/release-gate-chip";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { browseReleaseGate } from "@/lib/browse/release-status";
import { titleRouteState } from "@/components/title/title-preview";
import { titlePrefetchHandlers } from "@/lib/prefetch";
import { SearchTitleAction } from "./search-title-action";

interface TitleResultCardProps {
  title: TitleResult;
  /** Kept for call-site compatibility; ignored — torrents live on the title page. */
  searchCategory?: string;
  /** The top-ranked work renders with a subtle best-match indicator. */
  featured?: boolean;
  /**
   * Controls under the text. Only rendered on cards without an href:
   * a button must never sit inside the card link.
   */
  actions?: ReactNode;
}

/**
 * One flat, hairline-divided search result row aligned to craft/search-result-row.js.
 * The title link and compact quick action are siblings so clicking Download never
 * navigates or nests a button inside a link.
 */
export function TitleResultCard({
  title,
  featured = false,
  actions,
}: TitleResultCardProps) {
  const gate = browseReleaseGate({ ...title, mediaType: title.isSeries ? "series" : "movie" });
  const typeLabel = mediaTypeLabel(
    title.mediaType,
    title.isSeries,
    title.format,
  );
  const accessibleName = [
    title.name,
    title.year ? String(title.year) : null,
    typeLabel,
    gate.label,
  ]
    .filter(Boolean)
    .join(", ");
  const metaParts = [typeLabel, title.year ? String(title.year) : null].filter(Boolean);

  const body = (
    <div className="flex min-w-0 items-center gap-3.5">
      <div className="relative h-[63px] w-[42px] shrink-0 overflow-hidden rounded-[5px] border border-white/[0.07] bg-muted">
        <PosterImage
          src={title.posterUrl}
          title={title.name}
          sizes="48px"
        />
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-[14px] font-medium leading-snug text-foreground">
            {title.name}
          </h2>
          {featured ? (
            <Badge variant="accent" className="shrink-0">Best match</Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
          {metaParts.length > 0 ? (
            <span className="tabular-nums">{metaParts.join(" · ")}</span>
          ) : null}
          <ReleaseGateChip gate={gate} />
        </div>
        {title.overview ? (
          <p className="hidden text-[12px] leading-snug text-subtle-foreground sm:line-clamp-1">
            {title.overview}
          </p>
        ) : null}
        {actions && !title.href ? (
          <div className="mt-1 flex flex-wrap items-center gap-2" data-title-card-actions>
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  );

  return (
    <article
      aria-label={accessibleName}
      data-title-card
      data-featured-result={featured ? "true" : undefined}
      data-unreleased={gate.gated ? "true" : undefined}
      className={cn(
        "group relative flex min-h-[82px] scroll-mt-24 items-center gap-2 px-2 py-2.5 transition-colors hover:bg-white/[0.035]",
        gate.gated && "opacity-60 saturate-[0.35]",
      )}
    >
      {title.href ? (
        <Link
          to={title.href}
          state={titleRouteState({
            title: title.name,
            year: title.year,
            posterUrl: title.posterUrl,
            mediaType: title.mediaType,
            format: title.format,
            isSeries: title.isSeries,
            overview: title.overview,
          })}
          {...titlePrefetchHandlers(title.href, { posterUrl: title.posterUrl })}
          aria-label={accessibleName}
          data-card-target="title"
          className="min-w-0 flex-1 rounded-md py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {body}
        </Link>
      ) : (
        <div className="min-w-0 flex-1">{body}</div>
      )}
      {title.href ? (
        <div className="shrink-0">
          <SearchTitleAction title={title} />
        </div>
      ) : null}
    </article>
  );
}

function mediaTypeLabel(
  mediaType: string | null | undefined,
  isSeries: boolean,
  format?: string | null,
): string | null {
  const t = (mediaType ?? "").toLowerCase();
  if (t === "movie") return "Movie";
  if (t === "tv" || t === "series") return "Series";
  if (t === "anime") {
    if (format === "MUSIC") return "Music video";
    if (format === "MOVIE" || !isSeries) return "Anime movie";
    return format === "ONA" || format === "OVA" ? format : "Anime series";
  }
  if (isSeries) return "Series";
  return null;
}

/**
 * Placeholder matching flat search row geometry so results swapping in never
 * shift the overlay or page (no CLS).
 */
export function TitleResultCardSkeleton({
  featured = false,
}: {
  featured?: boolean;
}) {
  return (
    <div
      className="flex min-h-[82px] items-center gap-3.5 px-2 py-2.5"
      aria-hidden
      data-title-card-skeleton
      data-featured-skeleton={featured ? "true" : undefined}
    >
      <Skeleton className="h-[63px] w-[42px] shrink-0 rounded-[5px]" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Skeleton className={cn("h-4 rounded", featured ? "w-2/3" : "w-1/2")} />
        <Skeleton className="h-3 w-1/4 rounded" />
      </div>
      <Skeleton className="size-9 shrink-0 rounded-lg" />
    </div>
  );
}
