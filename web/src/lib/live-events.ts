import { useEffect, useSyncExternalStore } from "react";
import { invalidateSwrCache } from "./swr-cache";

export type LiveEventType = "downloads" | "watchlist" | "notifications" | "title";

export interface LiveEvent {
  type: LiveEventType;
  workKey?: string;
}

type EventHandler = (event: LiveEvent) => void;

const LIVE_EVENT_TYPES: readonly LiveEventType[] = [
  "downloads",
  "watchlist",
  "notifications",
  "title",
];

let source: EventSource | null = null;
let connected = false;
let refCount = 0;
let hadDisconnect = false;
const connectionListeners = new Set<() => void>();
const eventListeners = new Set<EventHandler>();

function setConnected(next: boolean) {
  if (connected === next) return;
  const reconnected = !connected && next && hadDisconnect;
  if (!next) hadDisconnect = true;
  connected = next;
  for (const listener of connectionListeners) listener();
  if (reconnected) {
    // Revalidate active views once after recovering from a dropped stream.
    invalidateSwrCache(
      (url) =>
        url.startsWith("/api/client/torrents") ||
        url.startsWith("/api/wanted") ||
        url.startsWith("/api/watchlist") ||
        url.startsWith("/api/notifications") ||
        isTitleDetailUrl(url),
    );
    for (const listener of eventListeners) {
      listener({ type: "downloads" });
      listener({ type: "notifications" });
    }
  }
}

function isTitleDetailUrl(url: string): boolean {
  return (
    url.startsWith("/api/title/") &&
    !url.includes("/extras") &&
    !url.includes("/progress")
  );
}

function workKeyMatchesUrl(url: string, workKey: string): boolean {
  const encoded = encodeURIComponent(workKey).toLowerCase();
  const raw = workKey.toLowerCase();
  const lower = url.toLowerCase();
  return lower.includes(`/api/title/${encoded}`) || lower.includes(`/api/title/${raw}`);
}

function dispatchLiveEvent(event: LiveEvent) {
  if (event.type === "downloads") {
    // Active downloads tick up to ~1/sec: notify only downloads/wanted lists;
    // mark cached title snapshots stale quietly so open Title pages only poll `/progress`.
    invalidateSwrCache(
      (url) => url.startsWith("/api/client/torrents") || url.startsWith("/api/wanted"),
    );
    invalidateSwrCache((url) => url.startsWith("/api/title/"), { notify: false });
  } else if (event.type === "watchlist") {
    invalidateSwrCache(
      (url) =>
        url.startsWith("/api/watchlist") ||
        url.startsWith("/api/library/watch-state") ||
        url.startsWith("/api/browse"),
    );
  } else if (event.type === "notifications") {
    invalidateSwrCache((url) => url.startsWith("/api/notifications"));
  } else if (event.type === "title") {
    const workKey = event.workKey?.trim();
    invalidateSwrCache((url) =>
      isTitleDetailUrl(url) && (!workKey || workKeyMatchesUrl(url, workKey)),
    );
  }

  for (const listener of eventListeners) {
    try {
      listener(event);
    } catch {
      // Never let one subscriber break live updates for others.
    }
  }
}

function handleMessagePayload(rawData: string, fallbackType?: LiveEventType) {
  setConnected(true);
  if (!rawData) return;
  try {
    const parsed = JSON.parse(rawData) as { type?: unknown; workKey?: unknown };
    const rawType = typeof parsed?.type === "string" ? parsed.type : fallbackType;
    if (rawType === "connected") return;
    if (
      rawType === "downloads" ||
      rawType === "watchlist" ||
      rawType === "notifications" ||
      rawType === "title"
    ) {
      const workKey = typeof parsed?.workKey === "string" ? parsed.workKey : undefined;
      dispatchLiveEvent({ type: rawType, workKey });
    }
  } catch {
    if (fallbackType) dispatchLiveEvent({ type: fallbackType });
  }
}

function startStream() {
  if (source || typeof window === "undefined" || typeof EventSource === "undefined") return;
  const es = new EventSource("/api/events/stream");
  source = es;
  es.onopen = () => {
    if (source === es) setConnected(true);
  };
  es.onerror = () => {
    if (source === es) setConnected(false);
  };
  es.onmessage = (event) => {
    if (source !== es) return;
    handleMessagePayload(typeof event.data === "string" ? event.data : "");
  };
  // Also listen for named SSE event types if the server emits `event: <type>`.
  for (const type of LIVE_EVENT_TYPES) {
    es.addEventListener(type, (event) => {
      if (source !== es) return;
      const data = (event as MessageEvent).data;
      handleMessagePayload(typeof data === "string" ? data : "", type);
    });
  }
}

function stopStream() {
  if (!source) return;
  source.close();
  source = null;
  setConnected(false);
  hadDisconnect = false;
}

/** Mount once at app shell level to keep one shared EventSource alive. */
export function useLiveEventsConnection(): void {
  useEffect(() => {
    refCount += 1;
    if (refCount === 1) startStream();
    return () => {
      refCount = Math.max(0, refCount - 1);
      if (refCount === 0) stopStream();
    };
  }, []);
}

export function isSseConnected(): boolean {
  return connected;
}

export function subscribeSseConnection(listener: () => void): () => void {
  connectionListeners.add(listener);
  return () => {
    connectionListeners.delete(listener);
  };
}

/** True while `/api/events/stream` is open; polling hooks use this to stay idle. */
export function useSseConnected(): boolean {
  return useSyncExternalStore(subscribeSseConnection, isSseConnected, () => false);
}

/** Subscribe to incoming live SSE events. */
export function subscribeLiveEvents(handler: EventHandler): () => void {
  eventListeners.add(handler);
  return () => {
    eventListeners.delete(handler);
  };
}
