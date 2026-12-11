/**
 * How the /downloads page is allowed to react to a torrent-list snapshot.
 *
 * Three rules the page depends on, kept pure here so they can be tested
 * without a browser and so the page cannot quietly regress them:
 *
 *  - **A failed read is not evidence of an empty client.** The 5s poll runs
 *    against a laptop that sleeps, a Wi-Fi drop, a dev server restarting.
 *    Blanking the list on any of those tells the user their downloads are
 *    gone, force-closes an open series dialog and announces a deletion that
 *    never happened. A failure surfaces an error and *keeps the last good
 *    data*; only a successful read replaces it — including replacing it with
 *    nothing, since failure bodies carry an empty `torrents: []` that must
 *    not be mistaken for proof the client is empty.
 *  - **Only an authoritative snapshot may auto-close the series dialog.** The
 *    dialog closes itself when its series really disappears (deleted). A
 *    quiet network failure must never trigger that path, so the close is
 *    gated on the last applied snapshot having actually succeeded.
 *  - **Older responses never overwrite newer ones.** Loads, polls and
 *    post-action refreshes race; a slow poll that started before a delete can
 *    land after the refresh that followed it and resurrect the deleted rows.
 *    Each request takes a monotonic generation and a response is applied only
 *    if it is at least as new as the newest already applied.
 */

/** Everything a snapshot is allowed to change on the page. */
export interface SnapshotState<T> {
  torrents: T[];
  error: string | null;
  /** The last applied snapshot was a complete, successful read of the client. */
  authoritative: boolean;
}

export type SnapshotResult<T> =
  | { ok: true; torrents: T[] }
  | { ok: false; error: string };

export function emptySnapshotState<T>(): SnapshotState<T> {
  return { torrents: [], error: null, authoritative: false };
}

/**
 * Fold a snapshot result into the page state. A success is authoritative and
 * replaces the rows; a failure keeps the last good rows and marks the state
 * non-authoritative so nothing downstream treats "we could not look" as "it
 * is not there".
 */
export function applySnapshot<T>(
  prev: SnapshotState<T>,
  result: SnapshotResult<T>,
): SnapshotState<T> {
  if (result.ok) {
    const torrents = reconcileRows(prev.torrents, result.torrents);
    if (prev.error === null && prev.authoritative && torrents === prev.torrents) {
      return prev;
    }
    return { torrents, error: null, authoritative: true };
  }
  return {
    torrents: prev.torrents,
    error: result.error,
    authoritative: false,
  };
}

/**
 * Structural sharing for polled/SSE snapshots: preserves exact object references
 * for unchanged rows so memoized download rows skip re-rendering on 1Hz ticks.
 */
function reconcileRows<T>(prev: T[], next: T[]): T[] {
  if (prev.length === 0 || next.length === 0) {
    return prev.length === 0 && next.length === 0 ? prev : next;
  }
  const byId = new Map<string, { item: T; sig: string }>();
  for (const item of prev) {
    const id = rowId(item);
    if (id != null) byId.set(id, { item, sig: JSON.stringify(item) });
  }
  let allSame = prev.length === next.length;
  const out = next.map((item, idx) => {
    const id = rowId(item);
    const old = id != null ? byId.get(id) : undefined;
    if (old && old.sig === JSON.stringify(item)) {
      if (allSame && prev[idx] !== old.item) allSame = false;
      return old.item;
    }
    allSame = false;
    return item;
  });
  return allSame ? prev : out;
}

function rowId(item: unknown): string | null {
  if (!item || typeof item !== "object") return null;
  const rec = item as { transferId?: unknown; hash?: unknown };
  if (typeof rec.transferId === "string" && rec.transferId) return rec.transferId;
  if (typeof rec.hash === "string" && rec.hash) return rec.hash;
  return null;
}

/**
 * Whether a response carrying generation `seq` may be applied, given the
 * newest generation already applied. Equal generations are allowed so a
 * single request can commit in more than one step.
 */
export function shouldApplySnapshot(seq: number, latestApplied: number): boolean {
  return seq >= latestApplied;
}

/**
 * Whether the open series dialog should close because its group is gone.
 * Requires proof: an open key, no group in the current derivation, and a last
 * snapshot that actually succeeded.
 */
export function shouldCloseMissingGroup(input: {
  openKey: string | null;
  groupFound: boolean;
  authoritative: boolean;
}): boolean {
  return Boolean(input.openKey) && !input.groupFound && input.authoritative;
}

/**
 * Select-all reflects the rows the user can actually see. Set-size equality
 * is wrong here because the series dialog writes into the *same* selection
 * set from rows the page's filters hide — three episodes checked inside a
 * dialog can equal the count of two visible rows and light up "all selected"
 * for a page where nothing is checked.
 */
export function areAllVisibleSelected(
  visibleHashes: readonly string[],
  selected: ReadonlySet<string>,
): boolean {
  return visibleHashes.length > 0 && visibleHashes.every((hash) => selected.has(hash));
}

/**
 * Toggling select-all only ever adds or removes the visible rows — selections
 * made inside the dialog for hidden rows are left alone.
 */
export function toggleVisibleSelection(
  visibleHashes: readonly string[],
  selected: ReadonlySet<string>,
): Set<string> {
  const next = new Set(selected);
  if (areAllVisibleSelected(visibleHashes, selected)) {
    for (const hash of visibleHashes) next.delete(hash);
    return next;
  }
  for (const hash of visibleHashes) next.add(hash);
  return next;
}
