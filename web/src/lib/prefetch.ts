import { buildDetailUrl, buildExtrasUrl } from "@/components/title/title-url";
import {
  readRememberedSeason,
  REMEMBERED_SEASON_COOKIE_NAME,
} from "@/lib/title/remembered-season";
import { prefetchApi } from "./swr-cache";

const HOVER_DEBOUNCE_MS = 80;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

function intOrNull(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Prefetches `/api/title/{workKey}` + `/extras` using the exact URL shape that
 * `TitleDetail` will request on navigation, plus the route chunk.
 */
export function prefetchTitleHref(href: string): void {
  if (!href || !href.startsWith("/title/")) return;
  try {
    const parsed = new URL(href, "http://torrentflow.local");
    const prefix = "/title/";
    if (!parsed.pathname.startsWith(prefix)) return;
    const workKey = decodeURIComponent(parsed.pathname.slice(prefix.length));
    if (!workKey) return;

    const sp = parsed.searchParams;
    const legacySeason = intOrNull(sp.get("s"));
    const rememberedSeason = readRememberedSeason(
      readCookie(REMEMBERED_SEASON_COOKIE_NAME),
      workKey,
    );
    const props = {
      workKey,
      title: sp.get("t"),
      year: intOrNull(sp.get("y")),
      mediaType: sp.get("type"),
      legacySeason,
      provider: sp.get("provider"),
      providerId: sp.get("providerId"),
      sourceType: sp.get("sourceType"),
      format: sp.get("format"),
      seriesHint: sp.get("series"),
      rememberedSeason,
    };
    const season = legacySeason ?? rememberedSeason ?? null;
    const detailUrl = buildDetailUrl({ ...props, season });
    const extrasUrl = buildExtrasUrl(props, season);

    void import("@/app/title/[workKey]/page").catch(() => {});
    void prefetchApi(detailUrl, { maxAgeMs: 20_000 });
    if (extrasUrl) void prefetchApi(extrasUrl, { maxAgeMs: 20_000 });
  } catch {
    // Ignore malformed hrefs.
  }
}

export function prefetchNavHref(href: string): void {
  if (!href) return;
  if (href === "/" || href.startsWith("/?")) {
    const parsed = new URL(href, "http://torrentflow.local");
    const type = parsed.searchParams.get("type");
    const genre = parsed.searchParams.get("genre");
    const qs = new URLSearchParams();
    if (type) qs.set("type", type);
    if (genre) qs.set("genre", genre);
    const api = qs.toString() ? `/api/browse?${qs.toString()}` : "/api/browse";
    void prefetchApi(api, { maxAgeMs: 20_000 });
    return;
  }
  if (href === "/watchlist" || href.startsWith("/watchlist?")) {
    void import("@/app/watchlist/page").catch(() => {});
    void prefetchApi("/api/watchlist/saved", { maxAgeMs: 15_000 });
    return;
  }
  if (href === "/downloads" || href.startsWith("/downloads?")) {
    void import("@/app/downloads/page").catch(() => {});
    void prefetchApi("/api/client/torrents", { maxAgeMs: 5_000 });
    void prefetchApi("/api/wanted", { maxAgeMs: 5_000 });
    return;
  }
  if (href === "/settings" || href.startsWith("/settings")) {
    void import("@/components/layout/context-panel-body").catch(() => {});
    void prefetchApi("/api/settings/client", { maxAgeMs: 20_000 });
    return;
  }
  if (href === "/notifications" || href.startsWith("/notifications")) {
    void import("@/components/layout/context-panel-body").catch(() => {});
    void prefetchApi("/api/notifications", { maxAgeMs: 10_000 });
  }
}

function schedule(key: string, fn: () => void) {
  if (timers.has(key)) return;
  const timer = setTimeout(() => {
    timers.delete(key);
    fn();
  }, HOVER_DEBOUNCE_MS);
  timers.set(key, timer);
}

function cancel(key: string) {
  const timer = timers.get(key);
  if (!timer) return;
  clearTimeout(timer);
  timers.delete(key);
}

/** Debounced hover/focus prefetch props for any `<Link to="/title/...">`. */
export function titlePrefetchHandlers(href: string | null | undefined) {
  if (!href || !href.startsWith("/title/")) return {};
  const key = `title:${href}`;
  return {
    onMouseEnter: () => schedule(key, () => prefetchTitleHref(href)),
    onMouseLeave: () => cancel(key),
    onFocus: () => schedule(key, () => prefetchTitleHref(href)),
    onBlur: () => cancel(key),
  };
}

/** Debounced hover/focus prefetch props for primary nav links & overlay triggers. */
export function navPrefetchHandlers(href: string) {
  const key = `nav:${href}`;
  return {
    onMouseEnter: () => schedule(key, () => prefetchNavHref(href)),
    onMouseLeave: () => cancel(key),
    onFocus: () => schedule(key, () => prefetchNavHref(href)),
    onBlur: () => cancel(key),
  };
}
