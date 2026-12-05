import { buildDetailUrl, buildExtrasUrl } from "@/components/title/title-url";
import type { SettingsSection } from "@/components/layout/context-panels";
import {
  readRememberedSeason,
  REMEMBERED_SEASON_COOKIE_NAME,
} from "@/lib/title/remembered-season";
import { prefetchApi } from "./swr-cache";

const HOVER_DEBOUNCE_MS = 60;
const MAX_PRELOADED_IMAGES = 80;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const preloadedImages = new Set<string>();
const decodedImages = new Set<string>();

function recordBounded(set: Set<string>, url: string) {
  set.delete(url);
  set.add(url);
  while (set.size > MAX_PRELOADED_IMAGES) {
    const oldest = set.keys().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

/** True when `url` has already finished decoding in this session (enables frame-0 paint). */
export function isImageDecoded(url: string | null | undefined): boolean {
  return Boolean(url && decodedImages.has(url));
}

/** Mark an image URL decoded after an `<img>` finishes loading. */
export function markImageDecoded(url: string | null | undefined): void {
  if (!url) return;
  recordBounded(decodedImages, url);
}

/**
 * Preload and pre-decode a hero poster/backdrop URL into the browser's image cache
 * before navigation so `TitlePreviewHero` / `TitleHero` paints with zero pop-in.
 */
export function preloadImageUrl(url: string | null | undefined): void {
  if (!url || typeof window === "undefined" || typeof Image === "undefined") return;
  if (preloadedImages.has(url)) return;
  recordBounded(preloadedImages, url);
  const img = new Image();
  img.decoding = "async";
  img.onload = () => markImageDecoded(url);
  img.src = url;
  if (typeof img.decode === "function") {
    void img.decode().then(() => markImageDecoded(url)).catch(() => {});
  }
}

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

export interface PrefetchTitleImages {
  posterUrl?: string | null;
  backdropUrl?: string | null;
}

/**
 * Prefetches `/api/title/{workKey}` + `/extras` in parallel (using the exact URL shape
 * that `TitleDetail` requests), the lazy route JS chunk, and pre-decodes hero artwork.
 */
export function prefetchTitleHref(href: string, images?: PrefetchTitleImages): void {
  if (!href || !href.startsWith("/title/")) return;
  if (images?.posterUrl) preloadImageUrl(images.posterUrl);
  if (images?.backdropUrl) preloadImageUrl(images.backdropUrl);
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
    void import("@/app/page").catch(() => {});
    void prefetchApi(api, { maxAgeMs: 20_000 });
    return;
  }
  if (href === "/watchlist" || href.startsWith("/watchlist?")) {
    void import("@/app/watchlist/page").catch(() => {});
    void prefetchApi("/api/watchlist/saved", { maxAgeMs: 15_000 });
    void prefetchApi("/api/library/watch-state", { maxAgeMs: 15_000 });
    return;
  }
  if (href === "/downloads" || href.startsWith("/downloads?")) {
    void import("@/app/downloads/page").catch(() => {});
    void prefetchApi("/api/client/torrents", { maxAgeMs: 5_000 });
    void prefetchApi("/api/wanted", { maxAgeMs: 5_000 });
    void prefetchApi("/api/library/roots", { maxAgeMs: 15_000 });
    void prefetchApi("/api/settings/client", { maxAgeMs: 20_000 });
    return;
  }
  if (href === "/settings" || href.startsWith("/settings")) {
    void import("@/components/layout/context-panel-body").catch(() => {});
    void import("@/app/settings/page").catch(() => {});
    void prefetchApi("/api/settings/client", { maxAgeMs: 20_000 });
    void prefetchApi("/api/library/roots", { maxAgeMs: 15_000 });
    return;
  }
  if (href === "/notifications" || href.startsWith("/notifications")) {
    void import("@/components/layout/context-panel-body").catch(() => {});
    void import("@/app/notifications/page").catch(() => {});
    void prefetchApi("/api/notifications", { maxAgeMs: 10_000 });
    return;
  }
  if (href === "/search" || href.startsWith("/search?")) {
    void import("@/app/search/page").catch(() => {});
    void import("@/components/search/search-overlay").catch(() => {});
    void import("@/components/search/search-overlay-results").catch(() => {});
  }
}

export function prefetchSettingsSection(section: SettingsSection): void {
  if (section === "downloads") {
    void prefetchApi("/api/library/roots", { maxAgeMs: 15_000 });
  } else if (section === "sources-settings") {
    void prefetchApi("/api/settings/sources", { maxAgeMs: 20_000 });
  } else if (section === "jellyfin-settings") {
    void prefetchApi("/api/settings/jellyfin", { maxAgeMs: 20_000 });
  } else if (section === "remote-access") {
    void prefetchApi("/api/settings/remote-access", { maxAgeMs: 20_000 });
  } else if (section === "desktop-app") {
    void prefetchApi("/api/desktop", { maxAgeMs: 20_000 });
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

/** Debounced pointerenter/focus prefetch props for any `<Link to="/title/...">`. */
export function titlePrefetchHandlers(
  href: string | null | undefined,
  images?: PrefetchTitleImages,
) {
  if (!href || !href.startsWith("/title/")) return {};
  const key = `title:${href}`;
  const trigger = () => schedule(key, () => prefetchTitleHref(href, images));
  const stop = () => cancel(key);
  return {
    onPointerEnter: trigger,
    onPointerLeave: stop,
    onFocus: trigger,
    onBlur: stop,
  };
}

/** Debounced pointerenter/focus prefetch props for primary nav links & overlay triggers. */
export function navPrefetchHandlers(href: string) {
  const key = `nav:${href}`;
  const trigger = () => schedule(key, () => prefetchNavHref(href));
  const stop = () => cancel(key);
  return {
    onPointerEnter: trigger,
    onPointerLeave: stop,
    onFocus: trigger,
    onBlur: stop,
  };
}

/** Debounced pointerenter/focus prefetch props for Settings sidebar category buttons. */
export function settingsSectionPrefetchHandlers(section: SettingsSection) {
  const key = `settings:${section}`;
  const trigger = () => schedule(key, () => prefetchSettingsSection(section));
  const stop = () => cancel(key);
  return {
    onPointerEnter: trigger,
    onPointerLeave: stop,
    onFocus: trigger,
    onBlur: stop,
  };
}
