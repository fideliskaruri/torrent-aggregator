import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useLocation, useNavigationType } from "react-router";
import { Button } from "@/components/ui/button";
import { LoadingGlyph } from "@/components/ui/loading";
import { TitleCard, TitleCardSkeleton } from "@/components/browse/title-card";
import { RailStrip } from "@/components/browse/rail";
import type { RailItem } from "@/lib/browse";
import type { TitleSimilar } from "./types";

// Ephemeral return context, not a catalogue/history store. Bound retained entries.
const relatedReturns = new Map<string, { href: string; left: number }>();

/** The catalogue card for a related title (also used by the collection page). */
export function similarToRailItem(item: TitleSimilar): RailItem {
  return {
    ...item, id: item.workKey, workKey: item.workKey,
    subtitle: [item.year, item.mediaType].filter((value) => value != null).join(" · ") || null,
    backdropUrl: null, availability: item.action.kind === "local" ? "ready" : null,
    infoHash: null, watchListItemId: null, season: null, episode: null,
  };
}

/** Provider recommendations reuse the catalogue card; title navigation has no acquisition side effect. */
export function MoreLikeThis({
  items,
  loading = false,
  heading = "More like this",
  error = null,
  stale = false,
  supported,
  complete,
  onRetry,
}: {
  items: TitleSimilar[];
  loading?: boolean;
  heading?: string;
  error?: string | null;
  stale?: boolean;
  supported?: boolean;
  complete?: boolean;
  onRetry?: () => void | Promise<unknown>;
}) {
  const [retrying, setRetrying] = useState(false);
  const location = useLocation();
  const navigation = useNavigationType();
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const awaitingRead = useRef(false);
  const sawRead = useRef(false);
  const section = useRef<HTMLElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const returnRetryFocus = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!awaitingRead.current) return;
    if (loading) sawRead.current = true;
    else if (sawRead.current) {
      awaitingRead.current = false;
      sawRead.current = false;
      inFlight.current = false;
      setRetrying(false);
    }
  }, [loading]);
  const incomplete = supported === true && complete === false;
  const needsRecovery = Boolean(error) || stale || incomplete;
  const pending = loading || retrying;
  const hasCards = items.length > 0;
  useEffect(() => {
    if (pending || needsRecovery || !returnRetryFocus.current) return;
    returnRetryFocus.current = false;
    const active = document.activeElement;
    if (active !== document.body && active !== retryButton.current) return;
    (section.current?.querySelector<HTMLAnchorElement>('a[href^="/title/"]') ??
      document.querySelector<HTMLElement>("#main-content"))?.focus({ preventScroll: true });
  }, [pending, needsRecovery, hasCards]);
  useEffect(() => {
    if (navigation !== "POP" || !hasCards || loading) return;
    const remembered = relatedReturns.get(location.key);
    if (!remembered) return;
    const link = [...section.current?.querySelectorAll<HTMLAnchorElement>('a[href^="/title/"]') ?? []]
      .find(item => item.getAttribute("href") === remembered.href);
    if (!link) return;
    relatedReturns.delete(location.key);
    const active = document.activeElement;
    if (active !== document.body && active !== document.querySelector("#main-content")) return;
    const viewport = section.current?.querySelector<HTMLElement>('[data-rail-scroller] [data-slot="scroll-area-viewport"]');
    if (viewport) viewport.scrollLeft = remembered.left;
    link.focus({ preventScroll: true });
  }, [navigation, location.key, hasCards, loading]);
  if (!hasCards && !pending && !needsRecovery) return null;
  // Unsupported is a successful absence, not a failed request. A real read failure
  // still needs recovery even when no support fact could be read.
  if (!hasCards && supported === false && !error && !pending) return null;

  function rememberReturn(event: MouseEvent<HTMLElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="/title/"]');
    const href = link?.getAttribute("href");
    if (!href) return;
    const viewport = section.current?.querySelector<HTMLElement>('[data-rail-scroller] [data-slot="scroll-area-viewport"]');
    relatedReturns.delete(location.key);
    relatedReturns.set(location.key, { href, left: viewport?.scrollLeft ?? 0 });
    if (relatedReturns.size > 40) relatedReturns.delete(relatedReturns.keys().next().value!);
  }

  async function retry() {
    if (!onRetry || inFlight.current || loading) return;
    returnRetryFocus.current = document.activeElement === retryButton.current;
    inFlight.current = true;
    setRetrying(true);
    try {
      const work = onRetry();
      if (work && typeof work.then === "function") await work;
      else { awaitingRead.current = true; return; }
    }
    catch { /* The existing extras query owns the displayed read failure; keep its cards and recovery. */ }
    finally {
      if (!awaitingRead.current) {
        inFlight.current = false;
        if (mounted.current) setRetrying(false);
      }
    }
  }

  const recovery = needsRecovery ? (
    <div className="flex min-h-11 items-center justify-between gap-3" data-related-recovery>
      <p role="status" className="text-xs text-subtle-foreground">
        {error ? hasCards ? "Couldn't refresh related titles." : "Couldn't load related titles." : stale ? "Related titles may be out of date." : "Some related titles couldn't be loaded."}
      </p>
      {onRetry ? <Button ref={retryButton} type="button" size="sm" variant="ghost" className="min-h-11 w-28 shrink-0"
        aria-label="Retry related titles" aria-busy={pending || undefined} aria-disabled={pending || undefined}
        onClick={() => void retry()}>
        {pending ? <LoadingGlyph className="size-3.5" /> : null}{pending ? "Retrying…" : "Retry"}
      </Button> : null}
    </div>
  ) : null;

  return (
    <section ref={section} onClickCapture={rememberReturn} aria-label={heading} aria-busy={pending || undefined} data-related-titles>
      {hasCards || pending && !needsRecovery ? <RailStrip id="title-similar" title={heading}
        itemCount={hasCards ? items.length : 10} className="py-0 sm:py-0">
        {hasCards ? items.map((item) => {
          return <TitleCard key={item.workKey} item={similarToRailItem(item)} presentation="artwork" actions="none" />;
        }) : Array.from({length: 10}, (_, index) => <TitleCardSkeleton key={index} presentation="artwork" />)}
      </RailStrip> : <h2 className="text-base font-semibold tracking-tight">{heading}</h2>}
      {recovery}
    </section>
  );
}
