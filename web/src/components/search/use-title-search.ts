import { useCallback, useEffect, useRef, useState } from "react";
import { get } from "@/lib/api";
import {
  DEFAULT_SCOPE_ID,
} from "@/lib/torrents/search-scopes";
import {
  parseWorkSearchScope,
  type WorkSearchHit,
  type WorkSearchScope,
} from "@/lib/search/work-search";
import { partialResultsNotice } from "./partial-results-notice";
import { titlesFromSearchHits } from "./title-search";
import type { TitleResult } from "./group-titles";
import {
  searchErrorMessage,
  searchRequestFor,
  searchUrlFor,
} from "./search-overlay-state";

interface TitleSearchResponse {
  results?: WorkSearchHit[];
  error?: string | null;
  partial?: boolean;
  failedProviders?: string[];
}

interface SearchCacheEntry {
  titles: TitleResult[];
  notice: string | null;
  storedAt: number;
}

const SEARCH_CACHE_MAX = 40;
const SEARCH_CACHE_TTL_MS = 5 * 60_000;
const searchCache = new Map<string, SearchCacheEntry>();

function readSearchCache(key: string): SearchCacheEntry | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.storedAt > SEARCH_CACHE_TTL_MS) {
    searchCache.delete(key);
    return null;
  }
  // Refresh LRU order on hit.
  searchCache.delete(key);
  searchCache.set(key, entry);
  return entry;
}

function writeSearchCache(key: string, titles: TitleResult[], notice: string | null) {
  searchCache.delete(key);
  searchCache.set(key, { titles, notice, storedAt: Date.now() });
  while (searchCache.size > SEARCH_CACHE_MAX) {
    const oldest = searchCache.keys().next().value;
    if (oldest === undefined) break;
    searchCache.delete(oldest);
  }
}

export function useTitleSearch(initial: { query?: string; category?: unknown } = {}) {
  const initialQuery = initial.query ?? "";
  const initialScope = parseWorkSearchScope(initial.category, DEFAULT_SCOPE_ID);
  const [query, setQuery] = useState(initialQuery);
  const [scopeId, setScopeId] = useState<WorkSearchScope>(initialScope);
  const [titles, setTitles] = useState<TitleResult[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(searchRequestFor(initialScope, initialQuery) != null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(false);
  const activeRef = useRef(false);

  const canCommit = useCallback((reqId: number) => {
    return mountedRef.current && activeRef.current && reqId === reqIdRef.current;
  }, []);

  const runSearch = useCallback((q: string, scope: WorkSearchScope) => {
    if (!mountedRef.current || !activeRef.current) return;
    const request = searchRequestFor(scope, q);
    if (!request) {
      setTitles([]);
      setError(null);
      setNotice(null);
      setLoading(false);
      return;
    }
    const cacheKey = `${scope}:${q.trim().toLowerCase()}`;
    const cached = readSearchCache(cacheKey);
    if (cached) {
      ++reqIdRef.current;
      abortRef.current?.abort();
      setTitles(cached.titles);
      setNotice(cached.notice);
      setError(null);
      setLoading(false);
      return;
    }

    const reqId = ++reqIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    setNotice(null);

    get<TitleSearchResponse>(request.url, { signal: controller.signal })
      .then((res) => {
        const body = res.data;
        if (!canCommit(reqId)) return;
        if (!res.ok) {
          setTitles([]);
          setNotice(null);
          setError(searchErrorMessage(res.status, body));
          setLoading(false);
          return;
        }
        const nextTitles = titlesFromSearchHits(body?.results ?? []);
        const nextNotice = partialResultsNotice({
          partial: body?.partial,
          failedProviders: body?.failedProviders,
        });
        if (!body?.partial) {
          writeSearchCache(cacheKey, nextTitles, nextNotice);
        }
        setTitles(nextTitles);
        setNotice(nextNotice);
        setLoading(false);
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        if (!canCommit(reqId)) return;
        setTitles([]);
        setNotice(null);
        setError("Could not reach the server.");
        setLoading(false);
      });
  }, [canCommit]);

  const cancelPending = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = null;
    abortRef.current?.abort();
  }, []);

  const openSearch = useCallback((initialQuery: string, initialScope: unknown) => {
    activeRef.current = true;
    const category = parseWorkSearchScope(initialScope);
    setScopeId(category);
    setQuery(initialQuery);
    setTitles([]);
    setError(null);
    setNotice(null);
    if (initialQuery) runSearch(initialQuery, category);
    else setLoading(false);
  }, [runSearch]);

  const deactivate = useCallback(() => {
    activeRef.current = false;
    cancelPending();
  }, [cancelPending]);

  const onQueryChange = useCallback((value: string) => {
    // Retire the prior query immediately, including during the debounce window.
    reqIdRef.current += 1;
    abortRef.current?.abort();
    setQuery(value);
    if (window.location.pathname === "/search") {
      window.history.replaceState(
        window.history.state,
        "",
        searchUrlFor(value, scopeId),
      );
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (value.trim().length < 2) {
      abortRef.current?.abort();
      setTitles([]);
      setError(null);
      setNotice(null);
      setLoading(false);
      return;
    }
    // The debounce is a wait, not evidence that a completed search found nothing.
    setLoading(true);
    setError(null);
    setNotice(null);
    debounceRef.current = setTimeout(() => runSearch(value, scopeId), 220);
  }, [runSearch, scopeId]);

  const onScopeChange = useCallback((next: WorkSearchScope) => {
    if (next === scopeId) return;
    setScopeId(next);
    cancelPending();
    setTitles([]);
    setError(null);
    setNotice(null);
    if (window.location.pathname === "/search") {
      window.history.replaceState(
        window.history.state,
        "",
        searchUrlFor(query, next),
      );
    }
    if (query.trim().length >= 2) runSearch(query, next);
    else setLoading(false);
  }, [cancelPending, query, runSearch, scopeId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeRef.current = false;
      cancelPending();
    };
  }, [cancelPending]);

  return {
    query,
    scopeId,
    titles,
    notice,
    error,
    loading,
    openSearch,
    deactivate,
    runSearch,
    onQueryChange,
    onScopeChange,
  };
}

export type TitleSearchState = ReturnType<typeof useTitleSearch>;
