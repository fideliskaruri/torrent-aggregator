import { SearchX } from "lucide-react";
import { TfEmptyState } from "@/components/tf/empty-state";
import { LoadingGlyph } from "@/components/ui/loading";
import { cn } from "@/lib/utils";
import type { TitleResult } from "./group-titles";
import {
  TitleResultCard,
  TitleResultCardSkeleton,
} from "./title-result-card";

interface TitleResultsListProps {
  titles: TitleResult[];
  loading: boolean;
  query: string;
  searchCategory?: string;
  /** Overlay renders a denser skeleton count than the full page. */
  skeletonCount?: number;
}

/**
 * Shared results surface — one TMDB title card per work, best match first.
 * Title links and compact download controls share the same result card.
 */
export function TitleResultsList({
  titles,
  loading,
  query,
  skeletonCount = 6,
}: TitleResultsListProps) {
  if (loading && titles.length === 0) {
    return (
      <div className="space-y-2" aria-busy data-results-loading>
        <p className="text-xs text-muted-foreground">Searching for “{query.trim()}”…</p>
        <div className="divide-y divide-white/[0.07] border-t border-white/[0.07]">
          <TitleResultCardSkeleton featured />
          {Array.from({ length: Math.max(0, skeletonCount - 1) }).map((_, i) => (
            <TitleResultCardSkeleton key={i} />
          ))}
        </div>
      </div>
    );
  }

  if (titles.length === 0) {
    if (!query.trim()) return null;
    return (
      <div data-results-empty>
        <TfEmptyState
          icon={SearchX}
          title={`No titles found for "${query.trim()}"`}
          description="Try another spelling."
          className="py-12"
        />
      </div>
    );
  }

  return (
    <div
      className="space-y-2"
      data-results-list
      aria-busy={loading || undefined}
      data-results-refining={loading ? "" : undefined}
    >
      {loading ? (
        <div
          className="flex items-center gap-2 text-xs text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <LoadingGlyph className="size-3.5 text-brand-foreground" />
          <span>Searching for “{query.trim()}”…</span>
        </div>
      ) : null}
      <div className={cn("divide-y divide-white/[0.07] border-t border-white/[0.07] transition-opacity duration-150", loading && "opacity-60")}>
        {titles.map((title, i) => (
          <TitleResultCard
            key={title.key}
            title={title}
            featured={i === 0}
          />
        ))}
      </div>
    </div>
  );
}
