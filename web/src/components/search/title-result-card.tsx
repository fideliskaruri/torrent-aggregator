import type { ReactNode } from "react";
import { Link } from "react-router";
import type { TitleResult } from "./group-titles";
import { cn } from "@/lib/utils";
import { MediaPoster, MediaPosterSkeleton } from "@/components/browse/media-poster-card";
import { ReleaseGateChip } from "@/components/browse/release-gate-chip";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { browseReleaseGate } from "@/lib/browse/release-status";
import { titleRouteState } from "@/components/title/title-preview";
import { titlePrefetchHandlers } from "@/lib/prefetch";
import { SearchTitleAction } from "./search-title-action";

interface TitleResultCardProps {
  title: TitleResult;
  /** Kept for call-site compatibility; ignored — torrents live on the title page. */
  searchCategory?: string;
  /** The top-ranked work renders larger, as the answer to the query. */
  featured?: boolean;
  /**
   * Controls under the text (e.g. the requester's Request button). Only rendered
   * on cards without an href: a button must never sit inside the card link.
   */
  actions?: ReactNode;
}

/**
 * One clickable card per TMDB title.
 *
 * The title link and compact action are siblings so clicking Download never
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

  const body = (
    <div className="flex gap-3 sm:gap-4">
      <MediaPoster variant="search" featured={featured} src={title.posterUrl} title={title.name} />

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="min-w-0 space-y-1">
          {featured ? (
            <Badge variant="accent">Best match</Badge>
          ) : null}
          <h2
            className={cn(
              "font-medium leading-snug text-foreground break-words",
              featured
                ? "text-base line-clamp-2 sm:text-lg"
                : "text-sm line-clamp-2",
            )}
          >
            <span>{title.name}</span>
            {title.year ? (
              <>
                <span
                  className="mx-1.5 text-subtle-foreground"
                  aria-hidden
                >
                  ·
                </span>
                <span className="font-normal tabular-nums text-subtle-foreground">
                  {title.year}
                </span>
              </>
            ) : null}
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {typeLabel ? (
              <Badge variant="outline" className="text-[12px] text-muted-foreground">{typeLabel}</Badge>
            ) : null}
            <ReleaseGateChip gate={gate} />
          </div>
        </div>
        {title.overview ? (
          <p className="hidden text-[12px] leading-snug text-subtle-foreground sm:line-clamp-2">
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

  const shellClass = cn(
    "group relative block scroll-mt-24 rounded-xl outline-none",
    "focus-visible:ring-2 focus-visible:ring-ring",
    gate.gated && "opacity-60 saturate-[0.35]",
  );
  const card = (
    <Card
      className={cn(
        "flex-row flex-wrap items-start gap-3 py-0 p-3 transition-shadow motion-reduce:transition-none sm:p-4",
        featured && "ring-brand/60",
        title.href && "group-hover:ring-foreground/25",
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
          {...titlePrefetchHandlers(title.href)}
          aria-label={accessibleName}
          data-card-target="title"
          className="min-w-0 flex-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {body}
        </Link>
      ) : body}
      {title.href ? <SearchTitleAction title={title} /> : null}
    </Card>
  );

  if (!title.href) {
    return (
      <article
        className={shellClass}
        data-title-card
        data-featured-result={featured ? "true" : undefined}
        data-unreleased={gate.gated ? "true" : undefined}
        aria-label={accessibleName}
      >
        {card}
      </article>
    );
  }

  return (
    <article
      aria-label={accessibleName}
      data-title-card
      data-featured-result={featured ? "true" : undefined}
      data-unreleased={gate.gated ? "true" : undefined}
      className={shellClass}
    >
      {card}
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
    if (format === "MOVIE" || !isSeries) return "Anime film";
    return format === "ONA" || format === "OVA" ? format : "Anime series";
  }
  if (isSeries) return "Series";
  return null;
}

/**
 * Placeholder matching real card geometry so results swapping in never shift
 * the page (no CLS).
 */
export function TitleResultCardSkeleton({
  featured = false,
}: {
  featured?: boolean;
}) {
  return (
    <Card
      className={cn("gap-0 py-0 p-3 sm:p-4", featured && "ring-brand/30")}
      aria-hidden
      data-title-card-skeleton
    >
      <div className="flex gap-3 sm:gap-4">
        <MediaPosterSkeleton variant="search" featured={featured} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-3 w-1/4" />
          <Skeleton className="h-3 w-4/5" />
        </div>
      </div>
    </Card>
  );
}
