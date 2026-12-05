import { useEffect } from "react";
import { prefetchApi } from "./swr-cache";

let warmed = false;

function scheduleIdle(fn: () => void, timeout: number): () => void {
  if ("requestIdleCallback" in window) {
    const id = window.requestIdleCallback(fn, { timeout });
    return () => window.cancelIdleCallback(id);
  }
  const timer = setTimeout(fn, Math.min(timeout, 400));
  return () => clearTimeout(timer);
}

function runCoreWarmup() {
  if (warmed) return;
  warmed = true;

  // Wave 1 (core): warm primary tabs & overlays into SWR cache so tab switches and gear/bell open on frame 0.
  void prefetchApi("/api/watchlist/saved", { maxAgeMs: 30_000 });
  void prefetchApi("/api/client/torrents", { maxAgeMs: 10_000 });
  void prefetchApi("/api/wanted", { maxAgeMs: 10_000 });
  void prefetchApi("/api/notifications", { maxAgeMs: 15_000 });
  void prefetchApi("/api/settings/client", { maxAgeMs: 30_000 });
  void prefetchApi("/api/library/roots", { maxAgeMs: 30_000 });

  // Preload lazy UI chunks during browser idle time so overlays & tabs never suspend.
  void import("@/components/layout/context-panel-body").catch(() => {});
  void import("@/app/watchlist/page").catch(() => {});
  void import("@/app/downloads/page").catch(() => {});
  void import("@/components/search/search-overlay").catch(() => {});
  void import("@/components/search/search-overlay-results").catch(() => {});

  // Wave 2 (deferred): warm secondary Browse sections & Title route chunk after initial TTI settles.
  setTimeout(() => {
    scheduleIdle(() => {
      void import("@/app/title/[workKey]/page").catch(() => {});
      void prefetchApi("/api/browse?type=films", { maxAgeMs: 60_000 });
      void prefetchApi("/api/browse?type=series", { maxAgeMs: 60_000 });
      void prefetchApi("/api/browse?type=anime", { maxAgeMs: 60_000 });
    }, 4_000);
  }, 1_200);
}

/** Schedules two-wave idle warmup after initial paint so TTI stays minimal. */
export function useIdleWarmup(): void {
  useEffect(() => {
    if (warmed || typeof window === "undefined") return;
    return scheduleIdle(runCoreWarmup, 2_000);
  }, []);
}
