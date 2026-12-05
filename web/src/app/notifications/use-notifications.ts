import { useEffect, useMemo, useRef, useState } from "react";
import { useApiQuery } from "@/hooks/use-api-query";
import { send } from "@/lib/api";
import { useSessionInfo } from "@/lib/session";

export const NOTIFICATIONS_CHANGED = "tf:notifications-read";

export interface NotificationItem {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
  createdAt: string;
  readAt: string | null;
  searchText: string;
  unread: boolean;
}

interface NotificationResponse {
  items: NotificationItem[];
  unreadCount: number;
}

export type NotificationOperationKind = "read-one" | "read-many" | "read-all" | "clear-all";
export type NotificationOperation = { kind: NotificationOperationKind; ids: readonly string[] };
export type NotificationMutationResult = {
  succeededIds: string[];
  failed: Array<{ id: string; message: string }>;
  stale: boolean;
};
type Scope = { identity: string; alive: boolean };
type Acknowledgement = { operation: object; createdAt: string; generation: number; readAt: string };
type GlobalAcknowledgement = {
  operation: object; kind: "read-all" | "clear-all"; captured: Map<string, string>;
  unreadCount: number; generation: number; readAt: string;
};
type Acknowledgements = { scope: Scope; rows: Map<string, Acknowledgement>; global?: GlobalAcknowledgement };
type Pending = NotificationOperation & { scope: Scope; token: object; promise: Promise<NotificationMutationResult> };

function parseNotifications(json: unknown): NotificationResponse {
  const body = (json ?? {}) as { items?: unknown; unreadCount?: unknown };
  const rows = Array.isArray(body.items) ? body.items : [];
  const items = rows.flatMap((value): NotificationItem[] => {
    const row = (value ?? {}) as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.title !== "string") return [];
    const bodyText = typeof row.body === "string" ? row.body : null;
    const readAt = typeof row.readAt === "string" ? row.readAt : null;
    return [{
      id: row.id,
      title: row.title,
      body: bodyText,
      link: typeof row.link === "string" ? row.link : null,
      createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
      readAt,
      searchText: `${row.title} ${bodyText ?? ""}`,
      unread: readAt == null,
    }];
  });
  return {
    items,
    unreadCount: typeof body.unreadCount === "number" && Number.isFinite(body.unreadCount)
      ? Math.max(0, Math.floor(body.unreadCount)) : items.filter((item) => item.unread).length,
  };
}

const messageFor = (error: unknown) => error instanceof Error ? error.message : "Could not update notifications. Try again.";
const emptyResult = (): NotificationMutationResult => ({ succeededIds: [], failed: [], stale: false });
const COMMAND_DEADLINE_MS = 15_000;
const UNCERTAIN_RESULT = "This notification update timed out. Its result is uncertain. Refresh to check what changed before retrying.";

export function useNotifications() {
  const session = useSessionInfo();
  const actorKey = JSON.stringify([session.role, session.via, session.email]);
  const scopeRef = useRef<Scope>({ identity: actorKey, alive: true });
  if (scopeRef.current.identity !== actorKey) scopeRef.current = { identity: actorKey, alive: true };
  const scope = scopeRef.current;
  useEffect(() => { scope.alive = true; return () => { scope.alive = false; }; }, [scope]);
  const owns = (captured: Scope) => captured.alive && scopeRef.current === captured;
  const source = useApiQuery<NotificationResponse>("/api/notifications", {
    refreshMs: 15_000, emptyOnUnauthorized: false, select: parseNotifications, dataIdentity: actorKey,
  });
  const [acks, setAcks] = useState<Acknowledgements>(() => ({ scope, rows: new Map() }));
  const operationsRef = useRef(new Map<string, Pending>());
  const [operations, setOperations] = useState<{ scope: Scope; values: NotificationOperation[] }>({ scope, values: [] });
  const data = useMemo(() => {
    if (!source.data || acks.scope !== scope) return source.data;
    const global = acks.global && source.dataAttempt < acks.global.generation ? acks.global : undefined;
    let unreadCount = source.data.unreadCount - (global?.unreadCount ?? 0);
    const items = source.data.items.flatMap((item) => {
      const captured = global?.captured.get(item.id) === item.createdAt;
      if (captured && global?.kind === "clear-all") return [];
      let next = captured && global?.kind === "read-all"
        ? { ...item, unread: false, readAt: global.readAt } : item;
      const ack = acks.rows.get(item.id);
      if (ack && ack.createdAt === item.createdAt && source.dataAttempt < ack.generation) {
        if (next.unread) unreadCount--;
        next = { ...next, unread: false, readAt: ack.readAt };
      }
      return [next];
    });
    // A global acknowledgement never erases notifications observed after capture.
    return { items, unreadCount: Math.max(0, items.filter((item) => item.unread).length, unreadCount) };
  }, [source.data, source.dataAttempt, acks, scope]);
  const latest = useRef(data);
  latest.current = data;
  useEffect(() => {
    setAcks((current) => {
      if (current.scope !== scope) return { scope, rows: new Map() };
      const rows = new Map([...current.rows].filter(([, ack]) => source.dataAttempt < ack.generation));
      const global = current.global && source.dataAttempt < current.global.generation ? current.global : undefined;
      return rows.size === current.rows.size && global === current.global ? current : { scope, rows, global };
    });
  }, [scope, source.dataAttempt]);

  const pending = operations.scope === scope ? operations.values : [];
  function publishPending(captured: Scope) {
    if (owns(captured)) setOperations({ scope: captured, values: [...operationsRef.current.values()]
      .filter((operation) => operation.scope === captured).map(({ kind, ids }) => ({ kind, ids })) });
  }
  function acknowledgeRows(captured: Scope, token: object, items: readonly NotificationItem[]) {
    if (!owns(captured)) return;
    const readAt = new Date().toISOString(); // Local acknowledgement until the authoritative readAt arrives.
    setAcks((current) => {
      const rows = current.scope === captured ? new Map(current.rows) : new Map<string, Acknowledgement>();
      for (const item of items) rows.set(item.id, { operation: token, createdAt: item.createdAt, generation: Infinity, readAt });
      return { scope: captured, rows, global: current.scope === captured ? current.global : undefined };
    });
  }

  function perform(kind: NotificationOperationKind, ids: readonly string[],
    action: (captured: Scope, token: object, signal: AbortSignal) => Promise<NotificationMutationResult>): Promise<NotificationMutationResult> {
    const captured = scope;
    if (!owns(captured)) return Promise.resolve({ ...emptyResult(), stale: true });
    const key = JSON.stringify([kind, [...ids].sort()]);
    const existing = operationsRef.current.get(key);
    if (existing?.scope === captured) return existing.promise;
    // List actions stay serialized; a target link may still make its own
    // best-effort single read without turning navigation into an await gate.
    if (kind !== "read-one" && [...operationsRef.current.values()].some((operation) => operation.scope === captured))
      return Promise.reject(new Error("Another notification change is finishing. Try again."));
    const token = {};
    let finish!: (result: NotificationMutationResult) => void;
    let fail!: (error: unknown) => void;
    const promise = new Promise<NotificationMutationResult>((resolve, reject) => { finish = resolve; fail = reject; });
    async function execute() {
      const controller = new AbortController();
      const deadline = window.setTimeout(() => controller.abort(), COMMAND_DEADLINE_MS);
      try {
        const result = await action(captured, token, controller.signal);
        return { ...result, stale: !owns(captured) };
      } catch (error) {
        throw controller.signal.aborted ? new Error(UNCERTAIN_RESULT) : error;
      } finally {
        window.clearTimeout(deadline);
        if (owns(captured)) {
          const generation = source.refetchWithGeneration();
          setAcks((current) => {
            if (current.scope !== captured) return current;
            const rows = new Map([...current.rows].map(([id, ack]) => [id,
              ack.operation === token ? { ...ack, generation } : ack]));
            const global = current.global?.operation === token ? { ...current.global, generation } : current.global;
            return { ...current, rows, global };
          });
        }
        if (operationsRef.current.get(key)?.token === token) operationsRef.current.delete(key);
        publishPending(captured);
        // Refetch the actual current badge; never broadcast copied private counts.
        // A timed-out response may have committed. Refresh the shared badge's
        // authoritative read as well; never leave it waiting for its poll.
        window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
      }
    }
    operationsRef.current.set(key, { scope: captured, token, kind, ids: [...ids], promise });
    publishPending(captured);
    // Start the accepted request in the click handler. A target link may unmount
    // this hook immediately; deferring its initial send would lose mark-as-read.
    void execute().then(finish, fail);
    return promise;
  }

  function readMany(ids: readonly string[], kind: "read-one" | "read-many") {
    const targets = [...new Set(ids)].map((id) => ({ id, item: latest.current?.items.find((item) => item.id === id) }));
    return perform(kind, targets.map((target) => target.id), async (captured, token, signal) => {
      const outcomes: Array<{ id: string; message?: string }> = new Array(targets.length);
      let next = 0;
      async function worker() {
        while (next < targets.length) {
          const index = next++, target = targets[index];
          let sent = false;
          try {
            if (!owns(captured)) throw new Error("Your notification session changed. Refresh before retrying.");
            if (signal.aborted) throw new Error(UNCERTAIN_RESULT);
            // A retained failed target can have fallen outside the latest100.
            // The actor-owned read endpoint still decides its actual existence.
            if (target.item?.unread !== false) {
              sent = true;
              const response = await send(`/api/notifications/read/${encodeURIComponent(target.id)}`, { method: "POST", signal });
              if (!response.ok) throw response.error ?? new Error("Could not mark this notification read. Try again.");
              if (target.item) acknowledgeRows(captured, token, [target.item]);
            }
            outcomes[index] = { id: target.id };
          } catch (error) { outcomes[index] = { id: target.id, message: signal.aborted
            ? sent ? UNCERTAIN_RESULT : "The time limit was reached before this notification was sent. Try again."
            : messageFor(error) }; }
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));
      return {
        succeededIds: outcomes.filter((outcome) => outcome.message == null).map((outcome) => outcome.id),
        failed: outcomes.flatMap((outcome) => outcome.message == null ? [] : [{ id: outcome.id, message: outcome.message }]),
        stale: false,
      };
    });
  }

  async function markRead(id: string) {
    const covering = [...operationsRef.current.values()].find((operation) => operation.scope === scope && operation.ids.includes(id));
    const result = covering ? await covering.promise : await readMany([id], "read-one");
    if (result.stale) return;
    const failed = result.failed.find((failure) => failure.id === id);
    if (failed) throw new Error(failed.message);
  }

  async function globalChange(kind: "read-all" | "clear-all") {
    const before = latest.current;
    const items = before?.items ?? [];
    const result = await perform(kind, items.map((item) => item.id), async (captured, token, signal) => {
      const response = await send(kind === "clear-all" ? "/api/notifications" : "/api/notifications/read-all",
        { method: kind === "clear-all" ? "DELETE" : "POST", signal });
      if (!response.ok) throw response.error ?? new Error("Could not update notifications. Try again.");
      if (owns(captured)) setAcks((current) => ({
        scope: captured, rows: current.scope === captured ? current.rows : new Map(),
        global: { operation: token, kind, captured: new Map(items.map((item) => [item.id, item.createdAt])),
          // Raw count includes earlier acknowledgements not yet confirmed by a
          // newer read; subtracting the projected count would double-count them.
          unreadCount: source.data?.unreadCount ?? before?.unreadCount ?? 0,
          generation: Infinity, readAt: new Date().toISOString() },
      }));
      return { ...emptyResult(), succeededIds: items.map((item) => item.id) };
    });
    if (result.failed.length && !result.stale) throw new Error(result.failed[0].message);
  }

  return {
    query: { ...source, data }, actorKey, busy: pending.length > 0, pending,
    markRead, markManyRead: (ids: readonly string[]) => readMany(ids, "read-many"),
    markAllRead: () => globalChange("read-all"), clearAll: () => globalChange("clear-all"),
  };
}
