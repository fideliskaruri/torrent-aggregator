import { useCallback, useEffect, useRef, useState } from "react";
import { listStorageRoots, type StorageRoot } from "@/lib/api/storage";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { useSseConnected } from "@/lib/live-events";
import { toast } from "@/lib/toast";

const POLL_MS = 10_000;

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready" };

export function useStorageRoots() {
  const [roots, setRoots] = useState<StorageRoot[]>([]);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const pending = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const sseConnected = useSseConnected();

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
