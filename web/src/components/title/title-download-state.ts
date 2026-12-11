import type { TitleEpisodeTransfer, TitleOwned, TitleTransferState } from "./types";
import type { TitleActionStatus } from "./title-actions";

/** Storage holds read as the server's reason when it names the drive ("Waiting for drive D:"). */
export function storageWaitLabel(
  state: TitleTransferState | null | undefined,
  reason?: string | null,
): string | null {
  const text = reason?.trim();
  if (state === "waiting_drive") return text?.startsWith("Waiting for drive") ? text : "Waiting for drive";
  if (state === "no_space") return "No drive has room";
  if (state === "needs_you") return "Needs you";
  if (state === "checking_files") return "Checking files";
  return null;
}

/** Every short label the main Download button shows; it is sized to the longest so changing state never resizes it. */
export const DOWNLOAD_BUTTON_LABELS = [
  "Download", "Retry download", "Checking files", "Downloading 100%", "Looking", "Queued #99", "Pick a source", "Downloaded",
] as const;

export type TitleDownloadVisualState =
  | "download"
  | "retry"
  | "queued"
  | "downloading"
  | "looking"
  | "pending"
  | "done";

export interface TitleDownloadPresentation {
  onDisk: boolean;
  held: boolean;
  state: TitleDownloadVisualState;
  label: string;
  progress: number | null;
  queuePosition: number | null;
}

export function isTitleOnDisk(target: {
  available?: boolean;
  owned?: TitleOwned | null;
  transfer?: TitleEpisodeTransfer | null;
}): boolean {
  return (
    target.available === true ||
    target.owned != null ||
    target.transfer?.status === "downloaded"
  );
}

/** Ownership and completed transfers alone are not evidence for native playback. */
export function titlePlayableMediaFileId(owned: TitleOwned | null | undefined): string | null {
  const id = owned?.mediaFileId;
  return id && owned.mediaFiles?.some(file => file.mediaFileId === id && file.present === true &&
    file.nativeOpenEligible !== false && (file.availability == null || file.availability === "available"))
    ? id : null;
}

export function titleDownloadPresentation(target: {
  available?: boolean;
  owned?: TitleOwned | null;
  transfer?: TitleEpisodeTransfer | null;
  fromPack?: boolean;
  actionStatus: TitleActionStatus;
}): TitleDownloadPresentation {
  const { transfer, actionStatus } = target;
  const onDisk = isTitleOnDisk(target);
  const held = transfer?.status === "downloaded" || (onDisk && !target.fromPack);
  if (transfer?.status === "failed" || actionStatus === "error") {
    return { onDisk, held, state: "retry", label: "Retry download", progress: null, queuePosition: null };
  }
  if (transfer?.state === "checking_files") {
    return { onDisk, held, state: "queued", label: "Checking files", progress: null, queuePosition: null };
  }
  if (transfer?.status === "downloading") {
    const progress = transfer.progress;
    return {
      onDisk,
      held,
      state: "downloading",
      label: `Downloading ${Math.floor(Math.max(0, Math.min(1, progress)) * 100)}%`,
      progress,
      queuePosition: null,
    };
  }
  if (transfer?.status === "queued") {
    const queuePosition = transfer.queuePosition ?? null;
    const storageLabel = storageWaitLabel(transfer.state, transfer.reason);
    const label =
      storageLabel ??
      (transfer.state === "looking"
        ? "Looking"
        : transfer.state === "waiting_pick"
          ? "Pick a source"
        : transfer.state === "waiting_season_list"
          ? transfer.reason ?? "Reading the torrent's file list"
        : transfer.state === "waiting_english"
          ? "Waiting for an English source"
          : transfer.state === "waiting_sources"
            ? transfer.reason ?? "Waiting for sources"
            : queuePosition != null
            ? `Queued #${queuePosition}`
            : "Queued");
    return { onDisk, held, state: transfer.state === "looking" ? "looking" : "queued", label, progress: null, queuePosition };
  }
  if (
    transfer?.state === "looking" ||
    transfer?.state === "waiting_english" ||
    transfer?.state === "waiting_season_list"
  ) {
    return {
      onDisk,
      held,
      state: transfer.state === "looking" ? "looking" : "queued",
      label: transfer.state === "looking" ? "Looking" :
        transfer.state === "waiting_english" ? "Waiting for an English source" :
          transfer.reason ?? "Reading the torrent's file list",
      progress: null,
      queuePosition: null,
    };
  }
  if (held || transfer?.status === "downloaded") {
    return { onDisk, held, state: "done", label: "Downloaded", progress: null, queuePosition: null };
  }
  if (actionStatus === "done") {
    return { onDisk, held, state: "done", label: "Queued", progress: null, queuePosition: null };
  }
  if (actionStatus === "pending") {
    return { onDisk, held, state: "pending", label: "Download", progress: null, queuePosition: null };
  }
  return { onDisk, held, state: "download", label: "Download", progress: null, queuePosition: null };
}
