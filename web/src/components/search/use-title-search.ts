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
  clearRecentSearches,
  mergeUniqueTitles,
  readRecentSearches,
  recordRecentSearch,
  searchLocalCatalog,
  titlesFromSuggestHits,
  type SuggestHit,
} from "./local-search";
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

interface SuggestResponse {
  suggestions?: SuggestHit[];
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
  const [titles, setTitles] = useState<TitleResult[]>(() =>
    initialQuery.trim() ? searchLocalCatalog(initialQuery, initialScope) : [],
  );
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readRecentSearches());
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(searchRequestFor(initialScope, initialQuery) != null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const suggestAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(false);
  const activeRef = useRef(false);

  const canCommit = useCallback((reqId: number) => {
    return mountedRef.current && activeRef.current && reqId === reqIdRef.current;
  }, []);

  const cancelPending = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = null;
    abortRef.current?.abort();
    suggestAbortRef.current?.abort();
  }, []);

  const runSearch = useCallback((q: string, scope: WorkSearchScope) => {
    if (!mountedRef.current || !activeRef.current) return;
    const request = searchRequestFor(scope, q);
    const localMatches = searchLocalCatalog(q, scope);
    if (!request) {
      setTitles(localMatches);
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
      suggestAbortRef.current?.abort();
      setTitles(cached.titles);
      setNotice(cached.notice);
      setError(null);
      setLoading(false);
      if (cached.titles.length > 0) {
        setRecentSearches(recordRecentSearch(q));
      }
      return;
    }

    const reqId = ++reqIdRef.current;
    abortRef.current?.abort();
    suggestAbortRef.current?.abort();
    const controller = new AbortController();
    const suggestController = new AbortController();
    abortRef.current = controller;
    suggestAbortRef.current = suggestController;

    setLoading(true);
    setError(null);
    setNotice(null);
    if (localMatches.length > 0) {
      setTitles(localMatches);
    }

    // Fast path: `/api/suggest` (1.35s soft deadline, <25ms warm) streams early matches
    // cleanly while keeping `loading=true` until full `/api/search/titles` settles.
    let fullSettled = false;
    const suggestQs = new URLSearchParams({ q: q.trim() });
    void get<SuggestResponse>(`/api/suggest?${suggestQs}`, { signal: suggestController.signal })
      .then((res) => {
        if (fullSettled || !canCommit(reqId) || !res.ok || !res.data?.suggestions?.length) return;
        const suggested = titlesFromSuggestHits(res.data.suggestions, scope);
        if (suggested.length === 0) return;
        setTitles(mergeUniqueTitles(suggested, localMatches));
      })
      .catch(() => {
        // Suggest is purely an accelerator; full search owns error reporting.
      });

    get<TitleSearchResponse>(request.url, { signal: controller.signal })
      .then((res) => {
        fullSettled = true;
        suggestController.abort();
        const body = res.data;
        if (!canCommit(reqId)) return;
        if (!res.ok) {
          const msg = searchErrorMessage(res.status, body);
          setTitles(localMatches);
          setNotice(localMatches.length > 0 ? `Showing cached matches — ${msg}` : null);
          setError(localMatches.length > 0 ? null : msg);
          setLoading(false);
          return;
        }
        const upstreamTitles = titlesFromSearchHits(body?.results ?? []);
        const merged = mergeUniqueTitles(upstreamTitles, localMatches).slice(0, 12);
        const nextNotice = partialResultsNotice({
          partial: body?.partial,
          failedProviders: body?.failedProviders,
        });
        if (!body?.partial) {
          writeSearchCache(cacheKey, merged, nextNotice);
        }
        setTitles(merged);
        setNotice(nextNotice);
        setLoading(false);
        if (merged.length > 0) {
          setRecentSearches(recordRecentSearch(q));
        }
      })
      .catch((cause: unknown) => {
        fullSettled = true;
        suggestController.abort();
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        if (!canCommit(reqId)) return;
        setTitles(localMatches);
        setNotice(localMatches.length > 0 ? "Showing cached matches — could not reach the server." : null);
        setError(localMatches.length > 0 ? null : "Could not reach the server.");
        setLoading(false);
      });
  }, [canCommit]);

  const openSearch = useCallback((initialQuery: string, initialScope: unknown) => {
    activeRef.current = true;
    const category = parseWorkSearchScope(initialScope);
    setScopeId(category);
    setQuery(initialQuery);
    setRecentSearches(readRecentSearches());
    setError(null);
    setNotice(null);
    if (initialQuery) {
      const localMatches = searchLocalCatalog(initialQuery, category);
      setTitles(localMatches);
      runSearch(initialQuery, category);
    } else {
      setTitles([]);
      setLoading(false);
    }
  }, [runSearch]);

  const deactivate = useCallback(() => {
    activeRef.current = false;
    cancelPending();
  }, [cancelPending]);

  const onQueryChange = useCallback((value: string) => {
    // Retire the prior query immediately, including during the debounce window.
    reqIdRef.current += 1;
    cancelPending();
    setQuery(value);
    if (window.location.pathname === "/search") {
      window.history.replaceState(
        window.history.state,
        "",
        searchUrlFor(value, scopeId),
      );
    }
    const trimmed = value.trim();
    const localMatches = trimmed ? searchLocalCatalog(value, scopeId) : [];

    if (trimmed.length < 2) {
      setTitles(localMatches);
      setError(null);
      setNotice(null);
      setLoading(false);
      return;
    }

    // Keystroke 0: show instant local catalog matches (<5ms) if found, or serve LRU hit immediately.
    const cacheKey = `${scopeId}:${trimmed.toLowerCase()}`;
    const cached = readSearchCache(cacheKey);
    if (cached) {
      setTitles(cached.titles);
      setNotice(cached.notice);
      setError(null);
      setLoading(false);
      if (cached.titles.length > 0) {
        setRecentSearches(recordRecentSearch(trimmed));
      }
      return;
    }

    if (localMatches.length > 0) {
      setTitles(localMatches);
    }
    // Keep refining spinner visible during debounce + network fetch.
    setLoading(true);
    setError(null);
    setNotice(null);
    debounceRef.current = setTimeout(() => runSearch(value, scopeId), 160);
  }, [cancelPending, runSearch, scopeId]);

  const onScopeChange = useCallback((next: WorkSearchScope) => {
    if (next === scopeId) return;
    setScopeId(next);
    cancelPending();
    setError(null);
    setNotice(null);
    if (window.location.pathname === "/search") {
      window.history.replaceState(
        window.history.state,
        "",
        searchUrlFor(query, next),
      );
    }
    const localMatches = query.trim() ? searchLocalCatalog(query, next) : [];
    setTitles(localMatches);
    if (query.trim().length >= 2) runSearch(query, next);
    else setLoading(false);
  }, [cancelPending, query, runSearch, scopeId]);

  const selectRecentSearch = useCallback((term: string) => {
    setQuery(term);
    if (window.location.pathname === "/search") {
      window.history.replaceState(
        window.history.state,
        "",
        searchUrlFor(term, scopeId),
      );
    }
    runSearch(term, scopeId);
  }, [runSearch, scopeId]);

  const clearRecent = useCallback(() => {
    setRecentSearches(clearRecentSearches());
  }, []);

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
    recentSearches,
    notice,
    error,
    loading,
    openSearch,
    deactivate,
    runSearch,
    onQueryChange,
    onScopeChange,
    selectRecentSearch,
    clearRecent,
  };
}

export type TitleSearchState = ReturnType<typeof useTitleSearch>;
