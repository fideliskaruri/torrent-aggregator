import type { BrowsePayload, RailItem } from "@/lib/browse";
import type { WatchlistItem, WatchlistResponse } from "@/lib/api/watchlist-types";
import { releaseStatus } from "@/lib/browse/release-status";
import { isSeriesMediaType } from "@/lib/metadata/media-type";
import type { WorkSearchScope } from "@/lib/search/work-search";
import { swrCacheEntries } from "@/lib/swr-cache";
import { titlePath } from "@/components/title/work-key";
import type { TitleResult } from "./group-titles";

const RECENT_SEARCHES_KEY = "tf:recent-searches";
const MAX_RECENT_SEARCHES = 8;
const MAX_LOCAL_MATCHES = 6;

export interface SuggestHit {
  title?: string;
  year?: number | null;
  mediaType?: string | null;
  posterUrl?: string | null;
  workKey?: string | null;
  href?: string | null;
  action?: TitleResult["action"];
}

export function readRecentSearches(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length >= 2)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

export function recordRecentSearch(query: string): string[] {
  const trimmed = query.trim();
  if (trimmed.length < 2 || typeof window === "undefined") return readRecentSearches();
  const lower = trimmed.toLowerCase();
  const next = [
    trimmed,
    ...readRecentSearches().filter((item) => item.toLowerCase() !== lower),
  ].slice(0, MAX_RECENT_SEARCHES);
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked; ignore.
  }
  return next;
}

export function clearRecentSearches(): string[] {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch {
      // Ignore.
    }
  }
  return [];
}

function matchesScope(mediaType: string | null, isSeries: boolean, scope: WorkSearchScope): boolean {
  if (scope === "all") return true;
  const kind = (mediaType ?? "").trim().toLowerCase();
  if (scope === "anime") return kind === "anime";
  if (scope === "movies") return !isSeries && kind !== "anime";
  if (scope === "series") return isSeries && kind !== "anime";
  return true;
}

function scoreTitle(name: string, queryLower: string, tokens: string[]): number {
  const lower = name.toLowerCase();
  if (lower === queryLower) return 4;
  if (lower.startsWith(queryLower)) return 3;
  if (lower.includes(queryLower)) return 2;
  if (tokens.length > 1 && tokens.every((token) => lower.includes(token))) return 1;
  return 0;
}

function fromRailItem(item: RailItem, now: Date): TitleResult | null {
  const key = item.workKey?.trim() || item.id?.trim();
  const name = item.title?.trim();
  if (!key || !name || !item.href) return null;
  const mediaType = (item.mediaType || "movie").toLowerCase();
  const isSeries = isSeriesMediaType(mediaType);
  const releaseDate = item.releaseDate ?? null;
  return {
    key,
    action: item.action,
    inTheatricalWindow: item.inTheatricalWindow,
    nextHomeReleaseAt: item.nextHomeReleaseAt,
    name,
    year: item.year ?? null,
    isSeries,
    mediaType,
    posterUrl: item.posterUrl ?? null,
    releaseDate,
    status: releaseStatus(releaseDate, now),
    href: item.href,
    overview: null,
  };
}

function fromWatchlistItem(item: WatchlistItem, now: Date): TitleResult | null {
  const key = item.workKey?.trim();
  const name = item.title?.trim();
  if (!key || !name) return null;
  const mediaType = (item.mediaType || "movie").toLowerCase();
  const isSeries = isSeriesMediaType(mediaType);
  const href = titlePath(key, { title: name, mediaType });
  const releaseDate = !isSeries ? (item.nextReleaseAt ?? null) : null;
  return {
    key,
    name,
    year: null,
    isSeries,
    mediaType,
    posterUrl: item.posterUrl ?? null,
    releaseDate,
    status: releaseStatus(releaseDate, now),
    href,
    overview: null,
  };
}

/** Map fast `/api/suggest` hits into `TitleResult` cards filtered by scope. */
export function titlesFromSuggestHits(
  hits: readonly SuggestHit[],
  scope: WorkSearchScope,
  now: Date = new Date(),
): TitleResult[] {
  const out: TitleResult[] = [];
  for (const hit of hits) {
    const key = hit.workKey?.trim();
    const name = hit.title?.trim();
    if (!key || !name || !hit.href) continue;
    const mediaType = (hit.mediaType || "movie").toLowerCase();
    const isSeries = isSeriesMediaType(mediaType);
    if (!matchesScope(mediaType, isSeries, scope)) continue;
    out.push({
      key,
      action: hit.action,
      name,
      year: hit.year ?? null,
      isSeries,
      mediaType,
      posterUrl: hit.posterUrl ?? null,
      releaseDate: null,
      status: releaseStatus(null, now),
      href: hit.href,
      overview: null,
    });
  }
  return out;
}

/**
 * Synchronous (<1ms) local-first search across cached Browse rails and
 * Watchlist items already sitting in the SWR cache.
 */
export function searchLocalCatalog(
  query: string,
  scope: WorkSearchScope,
  now: Date = new Date(),
): TitleResult[] {
  const queryLower = query.trim().toLowerCase();
  if (!queryLower) return [];
  const tokens = queryLower.split(/\s+/).filter(Boolean);

  const byKey = new Map<string, { score: number; result: TitleResult; fromWatchlist: boolean }>();

  const consider = (result: TitleResult | null, fromWatchlist: boolean) => {
    if (!result) return;
    if (!matchesScope(result.mediaType, result.isSeries, scope)) return;
    const score = scoreTitle(result.name, queryLower, tokens);
    if (score === 0) return;
    const normKey = result.key.toLowerCase();
    const existing = byKey.get(normKey);
    if (!existing) {
      byKey.set(normKey, { score, result, fromWatchlist });
      return;
    }
    // Prefer entry that carries an action or poster, keeping highest score.
    const preferNew =
      (!existing.result.action && Boolean(result.action)) ||
      (!existing.result.posterUrl && Boolean(result.posterUrl));
    byKey.set(normKey, {
      score: Math.max(existing.score, score),
      result: preferNew ? result : existing.result,
      fromWatchlist: existing.fromWatchlist || fromWatchlist,
    });
  };

  for (const [url, raw] of swrCacheEntries()) {
    if (!raw || typeof raw !== "object") continue;
    if (url === "/api/browse" || url.startsWith("/api/browse?")) {
      const payload = raw as Partial<BrowsePayload>;
      if (!Array.isArray(payload.rails)) continue;
      for (const rail of payload.rails) {
        if (!Array.isArray(rail?.items)) continue;
        for (const item of rail.items) {
          consider(fromRailItem(item, now), false);
        }
      }
    } else if (url === "/api/watchlist/saved" || url.startsWith("/api/watchlist/saved?")) {
      const payload = raw as Partial<WatchlistResponse>;
      if (!Array.isArray(payload.items)) continue;
      for (const item of payload.items) {
        consider(fromWatchlistItem(item, now), true);
      }
    }
  }

  return Array.from(byKey.values())
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.fromWatchlist !== b.fromWatchlist) return a.fromWatchlist ? -1 : 1;
      return a.result.name.localeCompare(b.result.name);
    })
    .slice(0, MAX_LOCAL_MATCHES)
    .map((entry) => entry.result);
}

/** Merge primary results with secondary matches without duplicating work keys. */
export function mergeUniqueTitles(
  primary: readonly TitleResult[],
  secondary: readonly TitleResult[],
): TitleResult[] {
  if (secondary.length === 0) return [...primary];
  if (primary.length === 0) return [...secondary];
  const seen = new Set(primary.map((item) => item.key.toLowerCase()));
  const merged = [...primary];
  for (const item of secondary) {
    const key = item.key.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}
