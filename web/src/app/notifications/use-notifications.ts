import { useEffect, useRef, useState } from "react";
import { useApiQuery } from "@/hooks/use-api-query";
import { send } from "@/lib/api";
import { useSseConnected } from "@/lib/live-events";
import { useSessionInfo } from "@/lib/session";

export const NOTIFICATIONS_CHANGED = "tf:notifications-read";
const MAX_VISIBLE = 20;

export interface NotificationItem {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
  createdAt: string;
  unread: boolean;
}

interface NotificationResponse {
  items: NotificationItem[];
  unreadCount: number;
}

function parseNotifications(json: unknown): NotificationResponse {
  const body = (json ?? {}) as { items?: unknown; unreadCount?: unknown };
  const rows = Array.isArray(body.items) ? body.items : [];
  const items = rows.slice(0, MAX_VISIBLE).flatMap((value): NotificationItem[] => {
    const row = (value ?? {}) as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.title !== "string") return [];
    const readAt = typeof row.readAt === "string" ? row.readAt : null;
    return [{
      id: row.id,
      title: row.title,
      body: typeof row.body === "string" ? row.body : null,
      link: typeof row.link === "string" ? row.link : null,
      createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
      unread: readAt == null,
    }];
  });
  return {
    items,
    unreadCount: typeof body.unreadCount === "number" && Number.isFinite(body.unreadCount)
      ? Math.max(0, Math.floor(body.unreadCount)) : items.filter((item) => item.unread).length,
  };
}

export function useNotifications() {
  const session = useSessionInfo();
  const sseConnected = useSseConnected();
  const actorKey = JSON.stringify([session.via, session.email]);
  const source = useApiQuery<NotificationResponse>("/api/notifications", {
    refreshMs: sseConnected ? 0 : 15_000,
    emptyOnUnauthorized: false,
    select: parseNotifications,
    dataIdentity: actorKey,
  });
  const [clearing, setClearing] = useState(false);
  const markingRef = useRef(false);

  // Auto-mark-read on open whenever unread notifications are loaded.
  const unreadCount = source.data?.unreadCount ?? 0;
  useEffect(() => {
    if (unreadCount <= 0 || markingRef.current) return;
    markingRef.current = true;
    void send("/api/notifications/read-all", { method: "POST" })
      .then((res) => {
        if (res.ok) window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
      })
      .finally(() => {
        markingRef.current = false;
      });
  }, [unreadCount, actorKey]);

  async function clearAll() {
    if (clearing) return;
    setClearing(true);
    try {
      const response = await send("/api/notifications", { method: "DELETE" });
      if (!response.ok) throw response.error ?? new Error("Could not clear notifications. Try again.");
      source.refetch();
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
    } finally {
      setClearing(false);
    }
  }

  return { query: source, actorKey, clearing, clearAll };
}
