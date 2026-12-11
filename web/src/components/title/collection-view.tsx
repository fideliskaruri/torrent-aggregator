import { Link } from "react-router";
import { TitleCard, TitleCardSkeleton } from "@/components/browse/title-card";
import { GRID } from "@/components/browse/rail-layout";
import { Button } from "@/components/ui/button";
import { useApiQuery } from "@/hooks/use-api-query";
import { similarToRailItem } from "./more-like-this";
import type { TitleSimilar } from "./types";

interface CollectionPayload {
  id: string;
  name: string;
  overview: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  items: TitleSimilar[];
  failure: { code: string; message: string } | null;
}

/** `/title/tmdbcollection:<id>`: a franchise's films, oldest first, as the same cards used everywhere else. */
export function CollectionView({ collectionId, fallbackName }: { collectionId: string; fallbackName: string | null }) {
  const query = useApiQuery<CollectionPayload>(`/api/collection/${encodeURIComponent(collectionId)}`);
  const data = query.data;
  const name = data?.name || fallbackName || "Collection";
  const failure = data?.failure ?? null;
  return (
    <section aria-labelledby="collection-heading" data-collection className="space-y-4 py-4 sm:py-6">
      <div className="space-y-1">
        <h1 id="collection-heading" className="text-title">{name}</h1>
        {data?.overview ? <p className="max-w-3xl text-[13px] leading-relaxed text-muted-foreground">{data.overview}</p> : null}
      </div>
      {query.loading && !data ? (
        <ul className={GRID} aria-busy="true">
          {Array.from({ length: 6 }, (_, index) => <TitleCardSkeleton key={index} presentation="artwork" />)}
        </ul>
      ) : query.error || (failure && data?.items.length === 0) ? (
        <div role="alert" className="surface flex flex-wrap items-center gap-3 px-4 py-6 text-[13px] text-subtle-foreground">
          <span>{failure?.message ?? "This collection could not be loaded."}</span>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void query.refetch()}>Try again</Button>
        </div>
      ) : data && data.items.length === 0 ? (
        <p className="surface px-4 py-6 text-[13px] text-subtle-foreground">No titles in this collection yet.</p>
      ) : (
        <ul className={GRID} data-collection-items>
          {data?.items.map((item) => (
            <TitleCard key={item.workKey} item={similarToRailItem(item)} presentation="artwork" actions="none" layout="grid" />
          ))}
        </ul>
      )}
      <p className="text-[12px] text-subtle-foreground"><Link to="/" className="underline-offset-4 hover:underline">Back to Browse</Link></p>
    </section>
  );
}
