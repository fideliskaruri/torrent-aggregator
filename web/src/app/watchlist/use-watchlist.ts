import { useEffect, useMemo, useRef, useState } from "react";
import { useApiQuery } from "@/hooks/use-api-query";
import { send } from "@/lib/api";
import { parseLibrary } from "@/lib/requests";
import { useSessionInfo } from "@/lib/session";
import { toast } from "@/lib/toast";
import { removeSavedWatchlistItem } from "@/lib/api/watchlist";
import type { WatchlistItem, WatchlistResponse } from "@/lib/api/watchlist-types";

type LibraryRow = {
  key?: string;
  id?: string;
  workKey?: string | null;
  title: string;
  mediaType: string;
  posterUrl: string | null;
  year?: number | null;
};

export type WatchlistPatch = {
  id: string;
  status?: string;
  monitored?: boolean;
  fromSeason?: number;
  fromEpisode?: number;
  preferredResolution?: number | null;
  automationRevision?: string;
};

export type WatchlistUpdateOptions = { onError?: (message: string) => void };

export type SavedRemovalResult = {
  removedIds: string[];
  failed: Array<{ id: string; message: string }>;
};

type LibraryWatchState = Pick<WatchlistItem, "id" | "watchState" | "jellyfinNextUp" | "jellyfin">;
type Scope = { identity: string; alive: boolean };
type Acknowledgement = { revision: string; readGeneration: number; item: WatchlistItem | null };
type Acknowledgements = { scope: Scope; rows: Map<string, Acknowledgement> };

const REFRESH_REMOVE = "This saved title changed. Refresh before removing it.";
const validRevision = (value: string | null | undefined): value is string =>
  typeof value === "string" && /^[a-f\d]{64}$/i.test(value);
const failureMessage = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

function readOnlyItem(row: LibraryRow): WatchlistItem {
  return {
    id: row.key ?? row.id ?? row.title,
    workKey: row.workKey ?? row.key,
    mediaType: row.mediaType,
    externalId: "",
    title: row.title,
    posterUrl: row.posterUrl,
    synopsis: null,
    rating: null,
    status: "available",
    updatedAt: "",
  };
}

export function useWatchlist(ownerSession: boolean, readOnly: boolean) {
  const session = useSessionInfo();
  const canManage = ownerSession && !readOnly;
  // Separates remote actors with the same role; preview role never grants access.
  const identity = JSON.stringify([ownerSession, readOnly, session.role, session.via, session.email]);
  const scopeRef = useRef<Scope>({ identity, alive: true });
  if (scopeRef.current.identity !== identity) scopeRef.current = { identity, alive: true };
  const scope = scopeRef.current;
  useEffect(() => {
    scope.alive = true;
    return () => { scope.alive = false; };
  }, [scope]);
  const owns = (captured: Scope) => captured.alive && scopeRef.current === captured;

  const owner = useApiQuery<WatchlistResponse>(
    ownerSession ? "/api/watchlist/saved" : null,
    { refreshMs: 30_000, emptyOnUnauthorized: false, dataIdentity: identity },
  );
  const requester = useApiQuery<WatchlistResponse>(
    ownerSession ? null : "/api/requester/library",
    {
      refreshMs: 60_000,
      emptyOnUnauthorized: false,
      dataIdentity: identity,
      select: (json) => ({ items: parseLibrary(json).map(readOnlyItem) }),
    },
  );
  const source = ownerSession ? owner : requester;
  const ownerItems = owner.data?.items ?? [];
  // Local rendering never waits for optional Jellyfin HTTP.
  const watchState = useApiQuery<{ items: LibraryWatchState[] }>(
    canManage && ownerItems.length > 0 ? "/api/library/watch-state" : null,
    { refreshMs: 30_000, dataIdentity: `${identity}:${ownerItems.map((item) => item.id).join("\n")}` },
  );
  const [acknowledgements, setAcknowledgements] = useState<Acknowledgements>(() => ({ scope, rows: new Map() }));
  const localItems = useMemo(() => {
    if (!ownerSession) return requester.data?.items ?? [];
    if (readOnly) return ownerItems.map(readOnlyItem);
    if (acknowledgements.scope !== scope) return ownerItems;
    return ownerItems.flatMap((item) => {
      const ack = acknowledgements.rows.get(item.id);
      // A read begun after acknowledgement is authoritative, including a re-save.
      if (!ack || owner.dataAttempt >= ack.readGeneration || item.savedRevision !== ack.revision) return [item];
      return ack.item ? [ack.item] : [];
    });
  }, [ownerSession, requester.data, readOnly, owner.data, owner.dataAttempt, acknowledgements, scope]);
  const latestItems = useRef(localItems);
  latestItems.current = localItems;
  const pending = useRef(new Map<string, { scope: Scope; revision: string; promise: Promise<void>; token: object }>());
  const updating = useRef(new Map<string, { scope: Scope }>());

  useEffect(() => {
    setAcknowledgements((current) => {
      if (current.scope !== scope) return { scope, rows: new Map() };
      const rows = new Map([...current.rows].filter(([, ack]) => owner.dataAttempt < ack.readGeneration));
      return rows.size === current.rows.size ? current : { scope, rows };
    });
  }, [scope, owner.dataAttempt]);

  const items = useMemo(() => {
    if (!canManage) return localItems;
    const byId = new Map((watchState.error ? [] : watchState.data?.items ?? []).map((item) => [item.id, item]));
    return localItems.map((item) => {
      const { watchState: _watchState, jellyfinNextUp: _nextUp, jellyfin: _jellyfin, ...local } = item;
      // Enrichment owns only these optional facts, never identity or availability.
      const extra = byId.get(item.id);
      return extra ? { ...local, watchState: extra.watchState, jellyfinNextUp: extra.jellyfinNextUp, jellyfin: extra.jellyfin } : local;
    });
  }, [localItems, canManage, watchState.data, watchState.error]);

  function acknowledge(captured: Scope, item: WatchlistItem, replacement: WatchlistItem | null) {
    if (!owns(captured)) return;
    const readGeneration = owner.refetchWithGeneration();
    if (!validRevision(item.savedRevision)) return;
    setAcknowledgements((current) => {
      const rows = current.scope === captured ? new Map(current.rows) : new Map<string, Acknowledgement>();
      const previous = rows.get(item.id);
      // A second command may act on an acknowledged item before its read arrives.
      // Keep matching the underlying pre-command row rather than flashing it back.
      const revision = previous && previous.item?.savedRevision === item.savedRevision && owner.dataAttempt < previous.readGeneration
        ? previous.revision : item.savedRevision!;
      rows.set(item.id, { revision, readGeneration, item: replacement });
      return { scope: captured, rows };
    });
  }

  async function update(body: WatchlistPatch, options?: WatchlistUpdateOptions): Promise<WatchlistItem | null> {
    const captured = scope;
    const item = latestItems.current.find((row) => row.id === body.id);
    const operation = { scope: captured };
    try {
      if (!canManage || !owns(captured)) throw new Error("You cannot change this Watchlist.");
      if (!item || updating.current.get(body.id)?.scope === captured || pending.current.get(body.id)?.scope === captured)
        throw new Error("This title is changing. Refresh before editing it again.");
      const changesAutomation = body.monitored != null || body.fromSeason != null || body.fromEpisode != null;
      const revision = item.automation?.revision ?? item.automationRevision;
      if (changesAutomation && (!validRevision(body.automationRevision) || body.automationRevision !== revision)) {
        owner.refetch();
        throw new Error("Auto-download changed. Refresh before saving these settings.");
      }
      updating.current.set(body.id, operation);
      const response = await send<{ item?: WatchlistItem }>("/api/watchlist", { method: "PATCH", body });
      if (!response.ok) throw response.error ?? new Error("Could not update this title. Try again.");
      if (!owns(captured)) return null;
      let updatedItem = response.data?.item;
      if (!updatedItem || updatedItem.id !== item.id) {
        owner.refetch();
        throw new Error("Refresh to see the updated title.");
      }
      // PATCH returns Project with fresh savedRevision; never reuse an old one if omitted.
      const latest = latestItems.current.find((row) => row.id === body.id);
      if (latest?.savedRevision !== item.savedRevision) {
        owner.refetch();
        options?.onError?.("This saved title changed. Close and reopen its settings before trying again.");
        return null;
      }
      const latestAutomationRevision = latest?.automation?.revision ?? latest?.automationRevision;
      if (latestAutomationRevision !== revision) {
        // Independent Stop/Enable changes Follow without changing saved membership.
        if (changesAutomation) {
          owner.refetch();
          options?.onError?.("Auto-download changed. Close and reopen these settings before trying again.");
          return null;
        }
        updatedItem = {
          ...updatedItem,
          automation: latest?.automation,
          automationRevision: latest?.automationRevision,
          monitored: latest?.monitored,
        };
      }
      acknowledge(captured, item, updatedItem);
      return updatedItem;
    } catch (error) {
      if (owns(captured)) {
        const message = failureMessage(error, "Could not update this title. Try again.");
        if (options?.onError) options.onError(message);
        else toast.error(message);
      }
      return null;
    } finally {
      if (updating.current.get(body.id) === operation) updating.current.delete(body.id);
    }
  }

  function remove(id: string, savedRevision?: string): Promise<void> {
    const captured = scope;
    const item = latestItems.current.find((row) => row.id === id);
    const revision = savedRevision ?? item?.savedRevision;
    if (!canManage || !owns(captured)) return Promise.reject(new Error("You cannot change this Watchlist."));
    const existing = pending.current.get(id);
    if (existing?.scope === captured && existing.revision === revision) return existing.promise;
    if (!item || item.saved !== true || item.savedId !== id || !validRevision(revision) || item.savedRevision !== revision) {
      owner.refetch();
      return Promise.reject(new Error(REFRESH_REMOVE));
    }
    if (updating.current.get(id)?.scope === captured || existing?.scope === captured)
      return Promise.reject(new Error("This title is changing. Try again after it finishes."));
    const token = {};
    const promise = Promise.resolve().then(async () => {
      try {
        const response = await removeSavedWatchlistItem(id, revision);
        if (!response.ok || response.data?.ok !== true) {
          if (owns(captured) && response.status === 409) owner.refetch();
          throw response.error ?? new Error(response.data?.error ?? "Could not remove this title. Try again.");
        }
        if (owns(captured)) acknowledge(captured, item, null);
      } finally {
        if (pending.current.get(id)?.token === token) pending.current.delete(id);
      }
    });
    pending.current.set(id, { scope: captured, revision, promise, token });
    return promise;
  }

  async function removeMany(ids: string[], savedRevisions?: Readonly<Record<string, string>>): Promise<SavedRemovalResult> {
    const captured = scope;
    const targets = [...new Set(ids)].map((id) => ({
      id,
      revision: savedRevisions ? savedRevisions[id] : latestItems.current.find((item) => item.id === id)?.savedRevision,
    }));
    const outcomes: Array<{ id: string; message?: string }> = new Array(targets.length);
    let next = 0;
    async function worker() {
      while (next < targets.length) {
        const index = next++;
        const target = targets[index];
        try {
          if (!owns(captured)) throw new Error("The active Watchlist changed. Refresh before retrying.");
          // A supplied confirmation map cannot silently substitute a refreshed incarnation.
          if (!validRevision(target.revision)) throw new Error(REFRESH_REMOVE);
          await remove(target.id, target.revision);
          outcomes[index] = { id: target.id };
        } catch (error) {
          outcomes[index] = { id: target.id, message: failureMessage(error, "Could not remove this title. Try again.") };
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));
    return {
      removedIds: outcomes.filter((outcome) => outcome.message == null).map((outcome) => outcome.id),
      failed: outcomes.flatMap((outcome) => outcome.message == null ? [] : [{ id: outcome.id, message: outcome.message }]),
    };
  }

  return {
    items,
    query: source,
    update,
    remove,
    removeMany,
    refresh: () => { source.refetch(); watchState.refetch(); },
  };
}
