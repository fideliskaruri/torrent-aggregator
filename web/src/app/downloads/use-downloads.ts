import { useCallback, useEffect, useRef, useState } from "react";
import { get } from "@/lib/api";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { readSwrCache, writeSwrCache } from "@/lib/swr-cache";
import { subscribeLiveEvents, useSseConnected } from "@/lib/live-events";
import { useMaxActiveDownloads } from "./use-max-active";
import {
  applySnapshot,
  emptySnapshotState,
  shouldApplySnapshot,
  type SnapshotState,
} from "./snapshot-sync";
import type { ClientTorrent } from "./types";
import { useWantedRows } from "@/components/wanted/wanted-actions";

const TORRENTS_URL = "/api/client/torrents";

function readCachedTorrents(): { torrents: ClientTorrent[]; storedAt: number } | null {
  const entry = readSwrCache(TORRENTS_URL);
  const body = entry?.data as { torrents?: unknown } | null | undefined;
  if (!entry || !body || !Array.isArray(body.torrents)) return null;
  return { torrents: body.torrents as ClientTorrent[], storedAt: entry.storedAt };
}

export function useDownloads(pausePolling: boolean) {
  const initialCacheRef = useRef<ReturnType<typeof readCachedTorrents> | undefined>(undefined);
  if (initialCacheRef.current === undefined) {
    initialCacheRef.current = readCachedTorrents();
  }
  const initialCache = initialCacheRef.current;

  const [snapshot, setSnapshot] = useState<SnapshotState<ClientTorrent>>(() =>
    initialCache
      ? { torrents: initialCache.torrents, error: null, authoritative: true }
      : emptySnapshotState<ClientTorrent>(),
  );
  const { torrents, error, authoritative } = snapshot;
  const [loading, setLoading] = useState(() => initialCache == null);
  const sseConnected = useSseConnected();
  const requestSeqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const inFlightRef = useRef<{
    controller: AbortController;
    promise: Promise<void>;
  } | null>(null);

  const invalidateInFlight = useCallback(() => {
    const previous = inFlightRef.current;
    inFlightRef.current = null;
    previous?.controller.abort();
    requestSeqRef.current += 1;
    appliedSeqRef.current = requestSeqRef.current;
    if (mountedRef.current) setLoading(false);
  }, []);

  const removeConfirmed = useCallback((transferIds: readonly string[]) => {
    if (!mountedRef.current) return;
    invalidateInFlight();
    const removed = new Set(transferIds);
    setSnapshot((previous) => {
      const nextTorrents = previous.torrents.filter((torrent) => !removed.has(torrent.transferId));
      writeSwrCache(TORRENTS_URL, { torrents: nextTorrents });
      return {
        torrents: nextTorrents,
        error: null,
        authoritative: true,
      };
    });
    setLoading(false);
  }, [invalidateInFlight]);

  const load = useCallback((opts?: { quiet?: boolean; coalesce?: boolean }): Promise<void> => {
    if (!mountedRef.current) return Promise.resolve();
    // Polling joins an existing read; an explicit refresh supersedes it.
    if (opts?.coalesce && inFlightRef.current) return inFlightRef.current.promise;
    inFlightRef.current?.controller.abort();
    if (!opts?.quiet) setLoading(true);
    const seq = ++requestSeqRef.current;
    const request = { controller: new AbortController(), promise: Promise.resolve() };
    inFlightRef.current = request;
    const commit = (apply: () => void) => {
      if (!mountedRef.current || request.controller.signal.aborted || inFlightRef.current !== request ||
          !shouldApplySnapshot(seq, appliedSeqRef.current)) return false;
      appliedSeqRef.current = seq;
      apply();
      return true;
    };
    request.promise = (async () => {
      try {
        // The API helper already parses JSON; avoid decoding the same list twice.
        const res = await get<{ torrents?: ClientTorrent[]; message?: string; error?: string }>(
          TORRENTS_URL, { signal: request.controller.signal });
        const data = res.data;
        if (!res.ok) throw new Error(data?.message || data?.error || res.error?.message || `TorrentFlow answered HTTP ${res.status}.`);
        if (!data || !Array.isArray(data.torrents)) throw new Error("Invalid downloads response from TorrentFlow.");
        writeSwrCache(TORRENTS_URL, data);
        const rows = data.torrents;
        commit(() => setSnapshot((previous) => applySnapshot(previous, {
          ok: true,
          torrents: rows,
        })));
      } catch (cause) {
        commit(() => setSnapshot((previous) => applySnapshot(previous, {
          ok: false,
          error: cause instanceof Error ? cause.message : String(cause),
        })));
      } finally {
        if (inFlightRef.current === request) {
          inFlightRef.current = null;
          if (mountedRef.current && !request.controller.signal.aborted) setLoading(false);
        }
      }
    })();
    return request.promise;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const cached = readCachedTorrents();
    if (cached && Date.now() - cached.storedAt < 1_500) {
      // Recently prefetched on hover or idle warmup; skip duplicate mount fetch.
      setLoading(false);
    } else {
      void load({ quiet: cached != null });
    }
    return () => {
      mountedRef.current = false;
      invalidateInFlight();
    };
  }, [invalidateInFlight, load]);

  useEffect(() => {
    return subscribeLiveEvents((event) => {
      if (event.type === "downloads" && !pausePolling) {
        void load({ quiet: true, coalesce: true });
      }
    });
  }, [load, pausePolling]);

  // Fallback polling only runs when SSE is disconnected.
  useVisiblePoll(() => load({ quiet: true, coalesce: true }), {
    intervalMs: 5_000,
    paused: pausePolling || sseConnected,
  });
  const maxActive = useMaxActiveDownloads({
    enabled: true,
    onSaved: () => void load({ quiet: true }),
  });
  const wanted = useWantedRows();

  return {
    torrents,
    error,
    authoritative,
    loading,
    load,
    invalidateInFlight,
    removeConfirmed,
    maxActive,
    wanted,
  };
}
