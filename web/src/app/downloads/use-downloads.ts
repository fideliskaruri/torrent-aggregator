import { useCallback, useEffect, useRef, useState } from "react";
import { get } from "@/lib/api";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { useMaxActiveDownloads } from "./use-max-active";
import {
  applySnapshot,
  emptySnapshotState,
  shouldApplySnapshot,
  type SnapshotState,
} from "./snapshot-sync";
import type { ClientTorrent } from "./types";
import { useWantedRows } from "@/components/wanted/wanted-actions";

export function useDownloads(pausePolling: boolean) {
  const [snapshot, setSnapshot] = useState<SnapshotState<ClientTorrent>>(() => emptySnapshotState<ClientTorrent>());
  const { torrents, error, authoritative } = snapshot;
  const [loading, setLoading] = useState(true);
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
    setSnapshot((previous) => ({
      torrents: previous.torrents.filter((torrent) => !removed.has(torrent.transferId)),
      error: null,
      authoritative: true,
    }));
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
          "/api/client/torrents", { signal: request.controller.signal });
        const data = res.data;
        if (!res.ok) throw new Error(data?.message || data?.error || res.error?.message || `TorrentFlow answered HTTP ${res.status}.`);
        if (!data || !Array.isArray(data.torrents)) throw new Error("Invalid downloads response from TorrentFlow.");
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
    void load();
    return () => {
      mountedRef.current = false;
      invalidateInFlight();
    };
  }, [invalidateInFlight, load]);
  useVisiblePoll(() => load({ quiet: true, coalesce: true }), {
    intervalMs: 5_000,
    paused: pausePolling,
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
