import { useCallback, useEffect, useRef, useState } from "react";
import { listStorageRoots, type StorageRoot, type JellyfinOrphanPath } from "@/lib/api/storage";
import { useApiQuery } from "@/hooks/use-api-query";
import { toast } from "@/lib/toast";

const POLL_MS = 10_000;

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready" };

export function useStorageRoots({ includeJellyfinPaths = false } = {}) {
  const [roots, setRoots] = useState<StorageRoot[]>([]);
  const orphanQuery = useApiQuery<{ paths: JellyfinOrphanPath[] }>(
    includeJellyfinPaths && roots.length > 0 ? "/api/jellyfin/orphan-paths" : null,
    { refreshMs: 60_000 },
  );
  const orphans = orphanQuery.error ? [] : orphanQuery.data?.paths ?? [];
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const pending = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(() => {
    if (!mounted.current) return Promise.resolve();
    if (inFlight.current) return inFlight.current;
    const requestController = new AbortController();
    controller.current = requestController;
    const request = (async () => {
      try {
        const next = await listStorageRoots(requestController.signal);
        if (requestController.signal.aborted) return;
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
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      controller.current?.abort();
      controller.current = null;
      inFlight.current = null;
    };
  }, [refresh]);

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
          if (mounted.current) orphanQuery.refetch();
        }
      }
    },
    [refresh, orphanQuery.refetch],
  );

  return { roots, setRoots, orphans, load, refresh, run, pending };
}

