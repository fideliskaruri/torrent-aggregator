import { useEffect, useRef, useState } from "react";
import { send } from "@/lib/api";
import { toast } from "@/lib/toast";
import { readJsonBody, sendErrorFromBody } from "@/lib/api-json";
import {
  parseTorrentSourceInput,
  TORRENT_SOURCE_INPUT_HINT,
} from "@/lib/torrents/magnet-input";
import type { ClientTorrent, TorrentRowAction } from "./types";
import { transferLabel, transfersLabel } from "./release-display";
import { completedDownloadSourceTarget } from "@/components/releases/completed-source";
import { openReleasePicker } from "@/components/releases/release-picker-store";
import type { useDownloads } from "./use-downloads";
import type { useDownloadsPageState, TitleChoice } from "./use-downloads-page-state";
import { deleteReplyOutcome, type DeleteOutcome } from "./download-delete-outcomes";

type Ui = ReturnType<typeof useDownloadsPageState>;
type Data = ReturnType<typeof useDownloads>;
type Selection = {
  openDeleteDialog: (rows: ClientTorrent[]) => void;
};
type ActionResult = { ok: true } | { ok: false; reason: string };

async function postRowAction(
  act: Exclude<TorrentRowAction, "find-another-release" | "change-source">,
  torrent: ClientTorrent,
): Promise<ActionResult> {
  const response = await send("/api/client/torrents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: act,
      transferIds: [torrent.transferId],
    }),
  }).catch(() => null);
  if (!response) return { ok: false, reason: "Couldn't reach TorrentFlow. Try again." };
  const body = await readJsonBody<{ ok?: boolean; message?: string; detail?: string; error?: string }>(response);
  if (response.ok && body?.ok !== false) return { ok: true };
  return {
    ok: false,
    reason: body?.detail?.trim() || body?.message?.trim() || body?.error?.trim() ||
      `TorrentFlow answered HTTP ${response.status}. Try again.`,
  };
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function useDownloadRowActions(
  ui: Ui,
  data: Data,
  selection: Selection,
) {
  const pendingRef = useRef<Record<string, string>>({});
  const [pendingActions, setPendingActions] = useState<Record<string, string>>({});
  const sendingRawRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const present = new Set(data.torrents.map((row) => row.transferId));
    const ids = ui.deleteResult?.items.filter((item) => item.outcome.status === "confirmed" && present.has(item.row.transferId)).map((item) => item.row.transferId) ?? [];
    if (ids.length) data.removeConfirmed(ids);
  }, [ui.deleteResult, data.torrents, data.removeConfirmed]);
  function beginPending(transfers: readonly ClientTorrent[], act: string) {
    if (transfers.some((torrent) => pendingRef.current[torrent.transferId])) return false;
    const next = { ...pendingRef.current };
    for (const torrent of transfers) next[torrent.transferId] = act;
    pendingRef.current = next;
    if (mounted.current) setPendingActions(next);
    return true;
  }
  function endPending(transfers: readonly ClientTorrent[]) {
    const next = { ...pendingRef.current };
    for (const torrent of transfers) delete next[torrent.transferId];
    pendingRef.current = next;
    if (mounted.current) setPendingActions(next);
  }

  async function action(act: TorrentRowAction, torrent: ClientTorrent) {
    if (pendingRef.current[torrent.transferId]) return;
    if (act === "change-source") {
      const target = completedDownloadSourceTarget(torrent);
      if (target) openReleasePicker({ ...target, onPicked: () => void data.load({ quiet: true }) });
      return;
    }
    if (act === "find-another-release") {
      ui.setFindAnotherTorrent(torrent);
      return;
    }
    if (!beginPending([torrent], act)) return;
    try {
      data.invalidateInFlight();
      const label = transferLabel(torrent);
      const verb = act === "force" ? "start" : act === "retry-filing" ? "retry" : act;
      const outcome = await postRowAction(act, torrent);
      if (!outcome.ok) {
        toast.error(`Couldn't ${verb} ${label}`, { description: outcome.reason });
        ui.setAnnouncement(`Couldn't ${verb} ${label}.`);
        return;
      }
      if (act === "force") {
        toast.success(`Started ${label}`);
        ui.setAnnouncement(`Started ${label}.`);
        return;
      }
      if (act === "retry-filing") {
        toast.success(`Trying ${label} again`);
        ui.setAnnouncement(`Trying ${label} again.`);
        return;
      }
      ui.setAnnouncement(`${act === "pause" ? "Paused" : "Resumed"} ${label}.`);
    } finally {
      endPending([torrent]);
      void data.load({ quiet: true });
    }
  }

  async function confirmFindAnother() {
    const torrent = ui.findAnotherTorrent;
    if (!torrent || ui.findingAnother || !beginPending([torrent], "find-another-release")) return;
    ui.setFindingAnother(true);
    const label = transferLabel(torrent);
    data.invalidateInFlight();
    try {
      const response = await send(`/api/downloads/${encodeURIComponent(torrent.transferId)}/find-another`, {
        method: "POST",
      });
      const body = await readJsonBody<{ ok?: boolean; message?: string; error?: string }>(response);
      if (!response.ok || body?.ok !== true) {
        toast.error(`Couldn't find another source for ${label}`, {
          description: body?.message?.trim() || body?.error?.trim() ||
            `TorrentFlow answered HTTP ${response.status}. Try again.`,
        });
        return;
      }
      ui.setFindAnotherTorrent(null);
      ui.setSelected((previous) => {
        if (!previous.has(torrent.transferId)) return previous;
        const next = new Set(previous);
        next.delete(torrent.transferId);
        return next;
      });
      toast.success(`Looking for another source of ${label}`);
      ui.setAnnouncement(`Looking for another source of ${label}.`);
    } catch {
      toast.error(`Couldn't find another source for ${label}`, {
        description: "Couldn't reach TorrentFlow. Try again.",
      });
    } finally {
      endPending([torrent]);
      ui.setFindingAnother(false);
      void data.load({ quiet: true });
    }
  }

  async function sendRawTorrent(choice: { workKey: string } | { plain: true } | null = null) {
    if (sendingRawRef.current) return;
    const parsed = parseTorrentSourceInput(ui.rawSendValue);
    if (!parsed) {
      ui.setRawSendError({ message: TORRENT_SOURCE_INPUT_HINT, field: "source" });
      return;
    }
    sendingRawRef.current = true;
    ui.setRawSendError(null);
    data.invalidateInFlight();
    ui.setSendingRaw(true);
    try {
      if (!(await ui.ensureDownloadSetup())) return;
      const response = await send("/api/torrent/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...parsed, ...choice, source: "manual", target: "primary", retention: "keep" }),
      });
      const body = await readJsonBody<{
        ok?: boolean; message?: string; error?: string;
        needsTitle?: boolean; choices?: TitleChoice[]; identified?: string | null;
      }>(response);
      if (response.ok && body?.needsTitle) {
        ui.setTitleChoices(body.choices ?? []);
      } else if (response.ok && body && body.ok !== false) {
        toast.success(body.identified ? `Added ${body.identified}` : body.message || "Added to downloads");
        ui.setRawSendValue("");
        ui.setTitleChoices(null);
      } else {
        ui.setRawSendError(sendErrorFromBody(body, response.status));
      }
    } catch (cause) {
      ui.setRawSendError({
        message: cause instanceof Error && cause.message ? cause.message : "Couldn't reach TorrentFlow. Try again.",
        field: null,
      });
    } finally {
      sendingRawRef.current = false;
      ui.setSendingRaw(false);
      void data.load({ quiet: true });
    }
  }

  async function actionMany(act: "pause" | "resume" | "delete", transfers: ClientTorrent[], deleteFiles = false, confirmCurrentFiles = false) {
    if (act === "delete") {
      if (transfers.some((row) => pendingRef.current[row.transferId])) return;
      const captured = ui.beginDeleteOperation(transfers, deleteFiles, ui.deletePrompt?.generation);
      if (!captured) {
        if (!ui.hasDeleteTask) toast.error("Couldn't delete this download. Refresh and try again.");
        return;
      }
      const { operation } = captured;
      const queued = operation.items.filter((item) => item.outcome.status === "queued");
      const selectedAtStart = ui.selected;
      const confirmed: string[] = [];
      let failure: string | null = null;
      let uncertain = false;
      const rows = queued.map((item) => item.row);
      if (!beginPending(rows, "delete")) {
        for (const row of rows) ui.deleteOwner.settle(operation.id, row.transferId, {
          status: "not-attempted", reason: "Another action is still running for this selection. No removal was sent.",
        });
        ui.finishDeleteOperation(operation.id);
        return;
      }
      data.invalidateInFlight();
      try {
        // Even record-only commands can share target/hash state. Keep the
        // reviewed backend order; never parallelize unknown copy dependencies.
        const groups = new Map<string, typeof queued>();
        for (const item of queued) {
          const key = item.row.hash || item.row.transferId;
          groups.set(key, [...(groups.get(key) ?? []), item]);
        }
        for (const group of groups.values()) {
          if (uncertain || !captured.isCurrentActor()) {
            for (const { row } of group) ui.deleteOwner.settle(operation.id, row.transferId, { status: "not-attempted", reason: uncertain
              ? "Not sent because an earlier removal is unknown and might still be running. No automatic retry."
              : "Not sent after leaving this owner view. No automatic retry." });
            continue;
          }
          for (const { row } of group)
            ui.deleteOwner.settle(operation.id, row.transferId, { status: "sending", reason: "Waiting for a command receipt." });
          let outcome: DeleteOutcome;
          try {
            const response = await send<{ ok?: boolean; message?: string; error?: string; code?: string }>("/api/client/torrents", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: { action: "delete", transferIds: group.map(item => item.row.transferId), deleteFiles,
                ...(deleteFiles && confirmCurrentFiles ? { confirmCurrentFiles: true } : {}) },
            });
            outcome = deleteReplyOutcome(response);
          } catch {
            outcome = { status: "unknown", reason: "Couldn't confirm deletion. Refresh to check its status." };
          }
          for (const { row } of group) ui.deleteOwner.settle(operation.id, row.transferId, outcome);
          if (outcome.status === "unknown") uncertain = true;
          if (outcome.status !== "confirmed") failure ??= outcome.reason;
          if (outcome.status === "confirmed") {
            const ids = group.map(item => item.row.transferId);
            confirmed.push(...ids);
            if (captured.isCurrentActor()) data.removeConfirmed(ids);
          }
        }
      } finally {
        if (captured.isCurrentView()) {
          ui.setSelected((previous) => {
            if (previous !== selectedAtStart) return previous;
            return new Set([...previous].filter((id) => !confirmed.includes(id)));
          });
          const message = failure
            ? `Couldn't ${deleteFiles ? "delete" : "remove"} ${rows.length - confirmed.length} download${rows.length - confirmed.length === 1 ? "" : "s"}.`
            : `${deleteFiles ? "Deleted" : "Removed"} ${confirmed.length} download${confirmed.length === 1 ? "" : "s"}.`;
          ui.setAnnouncement(message);
          if (failure) toast.error(message, { description: failure });
        }
        ui.finishDeleteOperation(operation.id);
        endPending(rows);
        if (captured.isCurrentActor()) void data.load({ quiet: true });
      }
      return;
    }
    if (!transfers.length || !beginPending(transfers, act)) return;
    try {
      data.invalidateInFlight();
      // A long series or Pause all must not fan out one request per episode at once.
      const outcomes: ActionResult[] = new Array(transfers.length);
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(3, transfers.length) }, async () => {
        while (next < transfers.length) {
          const index = next++;
          outcomes[index] = await postRowAction(act, transfers[index]);
        }
      }));
      const reasons = outcomes.flatMap((outcome) => outcome.ok ? [] : [outcome.reason]);
      const done = transfers.length - reasons.length;
      const verb = act === "pause" ? "Paused" : "Resumed";
      const what = transfersLabel(transfers);
      if (!reasons.length) {
        toast.success(`${verb} ${what}`);
        ui.setAnnouncement(`${verb} ${what}.`);
      } else if (done > 0) {
        const summary = `${verb} ${done} of ${transfers.length} downloads`;
        toast.warning(summary, { description: `${plural(reasons.length, "download")} couldn't ${act}: ${reasons[0]}` });
        ui.setAnnouncement(`${summary}.`);
      } else {
        toast.error(`Couldn't ${act} ${what}`, { description: reasons[0] });
        ui.setAnnouncement(`Couldn't ${act} ${what}.`);
      }
    } finally {
      // A failed bulk response can follow a partial server mutation. Only a
      // successful snapshot can tell us which transfers still exist.
      endPending(transfers);
      void data.load({ quiet: true });
    }
  }

  function openBulkDelete() {
    selection.openDeleteDialog(data.torrents.filter((torrent) => ui.selected.has(torrent.transferId)));
  }

  return { action, confirmFindAnother, sendRawTorrent, actionMany, openBulkDelete, pendingActions };
}
