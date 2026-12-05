import { useEffect } from "react";
import { prefetchApi } from "./swr-cache";

let warmed = false;

function runWarmup() {
  if (warmed) return;
  warmed = true;

  // Warm the core tabs & overlays into SWR cache so tab switches and gear/bell open on frame 0.
  void prefetchApi("/api/watchlist/saved", { maxAgeMs: 30_000 });
  void prefetchApi("/api/client/torrents", { maxAgeMs: 10_000 });
  void prefetchApi("/api/wanted", { maxAgeMs: 10_000 });
  void prefetchApi("/api/notifications", { maxAgeMs: 15_000 });
  void prefetchApi("/api/settings/client", { maxAgeMs: 30_000 });

  // Preload lazy UI chunks during browser idle time so overlays & tabs never suspend.
  void import("@/components/layout/context-panel-body").catch(() => {});
  void import("@/app/watchlist/page").catch(() => {});
  void import("@/app/downloads/page").catch(() => {});
  void import("@/components/search/search-overlay").catch(() => {});
  void import("@/components/search/search-overlay-results").catch(() => {});
}

/** Schedules one-shot idle warmup after the initial paint settles. */
export function useIdleWarmup(): void {
  useEffect(() => {
    if (warmed || typeof window === "undefined") return;
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(() => runWarmup(), { timeout: 2_000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(runWarmup, 350);
    return () => clearTimeout(timer);
  }, []);
}
