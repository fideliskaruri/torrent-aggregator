import { useCallback, useEffect, useRef, useState } from "react";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { ApiError, get } from "@/lib/api";
import { requestDeadlineMs } from "@/lib/observability/poll-schedule";
import {
  joinInFlightPrefetch,
  readSwrCache,
  subscribeSwrInvalidation,
  writeSwrCache,
} from "@/lib/swr-cache";

export type ApiQueryState<T> = {
  data: T | null;
  loading: boolean;
  refreshing: boolean;
  /** Actual active read, including a retry that retains an earlier error. */
  fetching: boolean;
  error: string | null;
  settled: boolean;
  /** Generation of the last committed response, for command/read reconciliation. */
  dataAttempt: number;
  refetch: () => void;
  refetchWithGeneration: () => number;
};

export type UseApiQueryOptions<T> = {
  deps?: readonly unknown[];
  enabled?: boolean;
  refreshMs?: number;
  select?: (json: unknown) => T;
  emptyOnUnauthorized?: boolean;
  dataIdentity?: string | null;
  /** Skip immediate revalidation if a prefetch populated cache within this window (ms). */
  freshMs?: number;
};

type RequestOwner = { generation: number; startedAt: number };

const DEFAULT_FRESH_MS = 1_500;

function readSelectedCache<T>(
  url: string | null,
  select?: (json: unknown) => T,
): { value: T; storedAt: number } | null {
  if (!url) return null;
  const entry = readSwrCache(url);
  if (!entry) return null;
  try {
    const value = select ? select(entry.data) : (entry.data as T);
    return { value, storedAt: entry.storedAt };
  } catch {
    return null;
  }
}

export function useApiQuery<T = unknown>(
  url: string | null,
  options: UseApiQueryOptions<T> = {},
): ApiQueryState<T> {
  const {
    deps = [],
    enabled = true,
    refreshMs = 0,
    select,
    emptyOnUnauthorized = true,
    dataIdentity = url,
    freshMs = DEFAULT_FRESH_MS,
  } = options;
  const active = Boolean(url) && enabled;

  const initialCacheRef = useRef<{ url: string | null; hit: { value: T; storedAt: number } | null } | null>(null);
  if (initialCacheRef.current === null) {
    initialCacheRef.current = {
      url,
      hit: active ? readSelectedCache(url, select) : null,
    };
  }
  const initialHit = initialCacheRef.current.hit;

  const [data, setData] = useState<T | null>(() => (initialHit ? initialHit.value : null));
  const [storedIdentity, setStoredIdentity] = useState<string | null>(() =>
    initialHit ? dataIdentity : null,
  );
  const [loading, setLoading] = useState(() => active && initialHit == null);
  const [refreshing, setRefreshing] = useState(false);
  const [errorState, setErrorState] = useState<{ url: string; message: string } | null>(null);
  const [settledUrl, setSettledUrl] = useState<string | null>(() =>
    initialHit && url ? url : null,
  );
  const [attempt, setAttempt] = useState(0);
  const attemptRef = useRef(0);
  const [dataAttempt, setDataAttempt] = useState(() => (initialHit ? 0 : -1));
  const requestRef = useRef<RequestOwner | null>(null);
  const generationRef = useRef(0);
  const settledOnceRef = useRef(initialHit != null);
  const selectRef = useRef(select);
  const settleTickRef = useRef<(() => void) | null>(null);
  const lastFetchedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    selectRef.current = select;
  });

  const refetchWithGeneration = useCallback(() => {
    const next = ++attemptRef.current;
    setAttempt(next);
    return next;
  }, []);
  const refetch = useCallback(() => { refetchWithGeneration(); }, [refetchWithGeneration]);

  // Listen to SWR cache invalidations (from SSE or mutations) to revalidate silently.
  useEffect(() => {
    if (!active || !url) return;
    return subscribeSwrInvalidation((matcher) => {
      if (matcher(url)) refetch();
    });
  }, [active, url, refetch]);

  useEffect(() => {
    if (!active || !url) return;
    const isInitialForUrl = lastFetchedUrlRef.current !== url;
    lastFetchedUrlRef.current = url;

    const cached = readSelectedCache(url, selectRef.current);
    if (cached && isInitialForUrl) {
      setData(cached.value);
      setStoredIdentity(dataIdentity);
      setErrorState(null);
      setSettledUrl(url);
      // If a hover prefetch or idle warmup just filled the cache, skip redundant duplicate fetch.
      if (freshMs > 0 && Date.now() - cached.storedAt < freshMs) {
        setDataAttempt(attempt);
        setLoading(false);
        setRefreshing(false);
        settledOnceRef.current = true;
        return;
      }
    }

    const generation = ++generationRef.current;
    const controller = new AbortController();
    const request = { generation, startedAt: Date.now() };
    requestRef.current = request;
    if (storedIdentity === dataIdentity || cached != null) {
      setRefreshing(true);
      setLoading(false);
    } else {
      setLoading(true);
      setRefreshing(false);
    }

    void (async () => {
      try {
        // If a hover prefetch or idle warmup is already in flight for this URL, join it
        // rather than issuing a duplicate network request.
        const inflight = isInitialForUrl ? joinInFlightPrefetch(url) : null;
        if (inflight) {
          const prefetched = await inflight;
          if (controller.signal.aborted) return;
          if (prefetched !== null) {
            const next = selectRef.current
              ? selectRef.current(prefetched)
              : (prefetched as T);
            setData(next);
            setDataAttempt(attempt);
            setStoredIdentity(dataIdentity);
            setErrorState(null);
            return;
          }
        }
        const result = await get<unknown>(url, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.status === 401 && emptyOnUnauthorized) {
          setData(null);
          setStoredIdentity(dataIdentity);
          setErrorState(null);
        } else if (!result.ok) {
          throw result.error ?? new ApiError(`Request failed (${result.status})`, result.status);
        } else {
          writeSwrCache(url, result.data);
          const next = selectRef.current
            ? selectRef.current(result.data)
            : (result.data as T);
          setData(next);
          setDataAttempt(attempt);
          setStoredIdentity(dataIdentity);
          setErrorState(null);
        }
      } catch (cause) {
        if (controller.signal.aborted || (cause as Error)?.name === "AbortError") return;
        const message = cause instanceof Error ? cause.message : "Something went wrong loading this.";
        setErrorState({ url, message });
      } finally {
        const ownsRequest = requestRef.current?.generation === generation;
        if (ownsRequest) requestRef.current = null;
        if (!controller.signal.aborted) settledOnceRef.current = true;
        if (ownsRequest) {
          settleTickRef.current?.();
          settleTickRef.current = null;
        }
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
          setSettledUrl(url);
        }
      }
    })();

    return () => {
      controller.abort();
      if (requestRef.current?.generation === generation) requestRef.current = null;
      settleTickRef.current?.();
      settleTickRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, active, attempt, emptyOnUnauthorized, dataIdentity, freshMs, ...deps]);

  const pollOnce = useCallback(() => {
    const request = requestRef.current;
    const deadline = requestDeadlineMs(refreshMs, !settledOnceRef.current);
    if (request && Date.now() - request.startedAt < deadline) {
      return new Promise<void>((resolve) => {
        const timer = setTimeout(done, deadline - (Date.now() - request.startedAt));
        function done() {
          clearTimeout(timer);
          if (settleTickRef.current === done) settleTickRef.current = null;
          resolve();
        }
        settleTickRef.current = done;
      });
    }

    refetch();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(done, deadline);
      function done() {
        clearTimeout(timer);
        if (settleTickRef.current === done) settleTickRef.current = null;
        resolve();
      }
      settleTickRef.current = done;
    });
  }, [refreshMs, refetch]);

  useVisiblePoll(pollOnce, { intervalMs: refreshMs, enabled: active });

  const identityMatches = storedIdentity === dataIdentity;
  // Synchronous frame-0 cache lookup when switching URLs on a mounted query (zero skeleton flash).
  const frameZeroCache =
    active && !identityMatches && url ? readSelectedCache(url, select) : null;
  const visibleError = errorState?.url === url ? errorState.message : null;
  const effectiveData = identityMatches ? data : (frameZeroCache?.value ?? null);
  const hasData = identityMatches || frameZeroCache != null;

  return {
    data: effectiveData,
    loading: active && !hasData && visibleError == null && (loading || settledUrl !== url),
    refreshing: active && hasData && refreshing,
    fetching: active && (loading || refreshing),
    error: visibleError,
    settled: active ? settledUrl === url || frameZeroCache != null : false,
    refetch,
    refetchWithGeneration,
    dataAttempt: identityMatches ? dataAttempt : frameZeroCache != null ? 0 : -1,
  };
}
