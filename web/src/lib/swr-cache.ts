import { get, onApiMutationSuccess } from "@/lib/api";

export interface SwrEntry {
  data: unknown;
  storedAt: number;
}

export type SwrUrlMatcher = (url: string) => boolean;
type InvalidationListener = (matcher: SwrUrlMatcher) => void;

const MAX_ENTRIES = 150;
const cache = new Map<string, SwrEntry>();
const inFlightPrefetches = new Map<string, Promise<unknown>>();
const listeners = new Set<InvalidationListener>();

/** Read a cached raw JSON response (refreshes LRU recency). */
export function readSwrCache(url: string): SwrEntry | null {
  const entry = cache.get(url);
  if (!entry) return null;
  cache.delete(url);
  cache.set(url, entry);
  return entry;
}

/** Store a raw JSON response in the bounded LRU cache. */
export function writeSwrCache(url: string, data: unknown): void {
  cache.delete(url);
  cache.set(url, { data, storedAt: Date.now() });
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Snapshot of all cached [url, rawData] pairs for local-first indexing. */
export function swrCacheEntries(): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  for (const [url, entry] of cache.entries()) {
    out.push([url, entry.data]);
  }
  return out;
}

/** Subscribe to invalidation signals so mounted queries silently revalidate. */
export function subscribeSwrInvalidation(listener: InvalidationListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Mark matching cache entries stale (retaining cached data for SWR rendering)
 * and optionally notify mounted readers to silently revalidate.
 */
export function invalidateSwrCache(
  target: string | SwrUrlMatcher,
  opts: { drop?: boolean; notify?: boolean } = {},
): void {
  const notify = opts.notify ?? true;
  const matcher: SwrUrlMatcher =
    typeof target === "string"
      ? (url) => url === target || url.startsWith(`${target}?`) || url.startsWith(`${target}/`)
      : target;

  for (const [url, entry] of cache.entries()) {
    if (!matcher(url)) continue;
    if (opts.drop) {
      cache.delete(url);
    } else {
      entry.storedAt = 0;
    }
  }
  if (notify) {
    for (const listener of listeners) {
      listener(matcher);
    }
  }
}

/** Join an already in-flight prefetch for `url` so hover-then-click never double-fetches. */
export function joinInFlightPrefetch(url: string): Promise<unknown> | null {
  return inFlightPrefetches.get(url) ?? null;
}

/**
 * Background prefetch into the SWR cache. Deduplicates concurrent calls and
 * skips if a fresh entry is already cached within `maxAgeMs`.
 */
export function prefetchApi(
  url: string,
  opts: { maxAgeMs?: number } = {},
): Promise<unknown> {
  const maxAgeMs = opts.maxAgeMs ?? 15_000;
  const existing = cache.get(url);
  if (existing && Date.now() - existing.storedAt < maxAgeMs) {
    return Promise.resolve(existing.data);
  }
  const active = inFlightPrefetches.get(url);
  if (active) return active;

  const task = get<unknown>(url)
    .then((res) => {
      if (res.ok && res.data !== undefined) {
        writeSwrCache(url, res.data);
        return res.data;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      if (inFlightPrefetches.get(url) === task) {
        inFlightPrefetches.delete(url);
      }
    });

  inFlightPrefetches.set(url, task);
  return task;
}

// Automatically mark related SWR entries stale whenever any confirmed mutation completes
// (without forcing duplicate refetches on views that manage their own refetch or SSE).
onApiMutationSuccess((path) => {
  if (path.startsWith("/api/watchlist")) {
    invalidateSwrCache(
      (url) =>
        url.startsWith("/api/watchlist") ||
        url.startsWith("/api/library/watch-state") ||
        url.startsWith("/api/browse") ||
        url.startsWith("/api/title/"),
      { notify: false },
    );
  } else if (
    path.startsWith("/api/downloads") ||
    path.startsWith("/api/client/torrents") ||
    path.startsWith("/api/wanted") ||
    path.startsWith("/api/library/ondemand") ||
    path.startsWith("/api/library/files")
  ) {
    invalidateSwrCache(
      (url) =>
        url.startsWith("/api/client/torrents") ||
        url.startsWith("/api/wanted") ||
        url.startsWith("/api/title/") ||
        url.startsWith("/api/browse") ||
        url.startsWith("/api/watchlist"),
      { notify: false },
    );
  } else if (path.startsWith("/api/notifications")) {
    invalidateSwrCache((url) => url.startsWith("/api/notifications"), { notify: false });
  } else if (path.startsWith("/api/settings")) {
    invalidateSwrCache((url) => url.startsWith("/api/settings"), { notify: false });
  }
});
