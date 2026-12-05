import { useCallback, useEffect, useRef, useState } from "react";
import { listStorageRoots, type StorageRoot } from "@/lib/api/storage";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { useSseConnected } from "@/lib/live-events";
import { joinInFlightPrefetch, readSwrCache, writeSwrCache } from "@/lib/swr-cache";
import { toast } from "@/lib/toast";

const POLL_MS = 10_000;
const ROOTS_URL = "/api/library/roots";

function readCachedRoots(): { roots: StorageRoot[]; storedAt: number } | null {
  const entry = readSwrCache(ROOTS_URL);
  const body = entry?.data as { roots?: unknown } | null | undefined;
  if (!entry || !body || !Array.isArray(body.roots)) return null;
  return { roots: body.roots as StorageRoot[], storedAt: entry.storedAt };
}

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready" };

export function useStorageRoots() {
  const initialCacheRef = useRef<ReturnType<typeof readCachedRoots> | undefined>(undefined);
  if (initialCacheRef.current === undefined) {
    initialCacheRef.current = readCachedRoots();
  }
  const initialCache = initialCacheRef.current;

  const [roots, setRoots] = useState<StorageRoot[]>(() => initialCache?.roots ?? []);
  const [load, setLoad] = useState<LoadState>(() =>
    initialCache ? { status: "ready" } : { status: "loading" },
  );
  const pending = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const sseConnected = useSseConnected();

  const refresh = useCallback((opts?: { joinPrefetch?: boolean }) => {
    if (!mounted.current) return Promise.resolve();
    if (inFlight.current) return inFlight.current;
    const requestController = new AbortController();
    controller.current = requestController;
    const request = (async () => {
      try {
        const joined = opts?.joinPrefetch ? joinInFlightPrefetch(ROOTS_URL) : null;
        if (joined) {
          const prefetched = (await joined) as { roots?: StorageRoot[] } | null;
          if (requestController.signal.aborted) return;
          if (prefetched && Array.isArray(prefetched.roots)) {
            if (pending.current === 0) setRoots(prefetched.roots);
            setLoad({ status: "ready" });
            return;
          }
        }
        const next = await listStorageRoots(requestController.signal);
        if (requestController.signal.aborted) return;
        writeSwrCache(ROOTS_URL, { roots: next });
        if (pending.current === 0) setRoots(next);
        setLoad({ status: "ready" });
      } catch (error) {
        if (requestController.signal.aborted) return;
        setLoad((current) => current.status === "ready" ? current
          : { status: "error", message: (error as Error).message });
      } finally {
        if (controller.current === requestController) {
          controller.current = null;
          inFlight.current = null;
        }
      }
    })();
    inFlight.current = request;
    return request;
  }, []);

  useEffect(() => {
    mounted.current = true;
    const cached = readCachedRoots();
    if (!cached || Date.now() - cached.storedAt >= 1_500) {
      void refresh({ joinPrefetch: true });
    }
    return () => {
      mounted.current = false;
      controller.current?.abort();
      controller.current = null;
      inFlight.current = null;
    };
  }, [refresh]);

  // Fallback polling only runs when SSE is disconnected.
  useVisiblePoll(() => refresh(), { intervalMs: POLL_MS, paused: sseConnected });

  const run = useCallback(
    async (work: () => Promise<unknown>) => {
      pending.current += 1;
      try {
        await work();
        return true;
      } catch (error) {
        toast.error((error as Error).message);
        return false;
      } finally {
        pending.current -= 1;
        // A pre-command poll must not overwrite the acknowledged new state.
        if (mounted.current) {
          controller.current?.abort();
          controller.current = null;
          inFlight.current = null;
          await refresh();
        }
      }
    },
    [refresh],
  );

  return { roots, setRoots, load, refresh, run, pending };
}
