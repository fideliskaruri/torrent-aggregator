import type { ClientTorrent } from "./types";

export type DeleteOutcome = { status: "queued" | "sending" | "confirmed" | "refused" | "unknown" | "not-attempted"; reason: string };
export type DeleteResult = {
  id: number; actor: string; deleteFiles: boolean; running: boolean;
  items: Array<{ row: ClientTorrent; outcome: DeleteOutcome }>;
};
export function deleteReplyOutcome(response: { ok: boolean; status: number; data: {
  ok?: boolean; code?: string; message?: string; error?: string;
} | null }): DeleteOutcome {
  if (response.ok && response.data?.ok === true) return { status: "confirmed", reason: "Removal acknowledged by TorrentFlow." };
  // The endpoint owner filter returns 403 before dispatching any command.
  if (response.status === 403) return { status: "refused", reason: "Owner access is required. No command was dispatched." };
  const reason = response.data?.code === "FileVerificationRequired"
    ? "The file could not be verified for deletion."
    : response.data?.message?.trim() || response.data?.error?.trim() || `Response HTTP ${response.status}.`;
  return { status: "unknown", reason: `${reason} Removal was not confirmed; some changes may already have happened.` };
}

/** One bounded in-memory task owner, not history. No I/O; survives route unmount. */
export function createDeleteOutcomeOwner() {
  let current: DeleteResult | null = null;
  let nextId = 0;
  const listeners = new Set<() => void>();
  const publish = (next: DeleteResult | null) => { current = next; for (const listener of listeners) listener(); };
  return {
    get: () => current,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start(actor: string, rows: ClientTorrent[], deleteFiles: boolean): DeleteResult | null {
      const unique = [...new Map(rows.map((row) => [row.transferId, { ...row }])).values()];
      if (!unique.length || unique.length > 500) return null;
      if (current) return null;
      publish({ id: ++nextId, actor, deleteFiles, running: true,
        items: unique.map((row) => ({ row, outcome: { status: "queued", reason: "Waiting to send." } })) });
      return current;
    },
    settle(id: number, transferId: string, outcome: DeleteOutcome) {
      if (current?.id !== id) return;
      publish({ ...current, items: current.items.map((item) => item.row.transferId === transferId ? { ...item, outcome } : item) });
    },
    // Settlement releases internal ownership. There is no user review task.
    finish(id: number) { if (current?.id === id) publish(null); },
  };
}
