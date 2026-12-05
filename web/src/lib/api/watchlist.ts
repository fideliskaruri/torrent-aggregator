import { get, send } from "@/lib/api";
import type { DeletePlan } from "./watchlist-types";

export interface TitleAutomationFacts {
  enabled: boolean;
  revision: string;
}

export interface SavedMembershipFacts {
  saved: boolean;
  savedId: string | null;
  savedRevision: string | null;
  automation?: TitleAutomationFacts;
  automationRevision?: string | null;
}

export interface SavedMembershipReply {
  item?: SavedMembershipFacts;
  error?: string;
}

/** Benign membership only: never substitute legacy removeWatchlistItem here. */
export function removeSavedWatchlistItem(id: string, savedRevision: string) {
  return send<{ ok: boolean; removed: boolean; id: string; error?: string }>(
    `/api/watchlist/saved/${encodeURIComponent(id)}?savedRevision=${encodeURIComponent(savedRevision)}`,
    { method: "DELETE" },
  );
}

/** Stops future Follow admissions; accepted downloads and files remain separate. */
export function stopTitleAutomation(workKey: string, automationRevision: string) {
  return send<{ ok: boolean; changed: boolean; automation: TitleAutomationFacts; error?: string }>(
    `/api/title/${encodeURIComponent(workKey)}/automation`,
    { method: "PUT", body: { enabled: false, automationRevision } },
  );
}

export function removeWatchlistItem(id: string, deleteAnyway = false) {
  return send<{ ok?: boolean }>(
    `/api/watchlist?id=${encodeURIComponent(id)}&confirm=true${deleteAnyway ? "&deleteAnyway=true" : ""}`,
    { method: "DELETE" },
  );
}

export function getDeletePlan(query: string) {
  return get<{ ok?: boolean; plan?: DeletePlan; message?: string; error?: string }>(
    `/api/library/delete?${query}`,
  );
}

export function deleteLibraryFiles(body: {
  watchListItemId: string;
  scope: "show" | "season";
  season?: number;
  confirm: true;
  deleteAnyway?: boolean;
  confirmCurrentFiles?: boolean;
}) {
  return send<{
    ok?: boolean;
    freedFiles?: number;
    message?: string;
    error?: string;
    failed?: unknown[];
    plan?: DeletePlan;
  }>("/api/library/delete", { method: "POST", body });
}
