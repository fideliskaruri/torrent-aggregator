import { send } from "@/lib/api";
import { deleteFailure } from "@/lib/api/delete-refusal";

function fileUrl(mediaFileId: string, action: "find-another" | "keep-new") {
  return `/api/library/files/${encodeURIComponent(mediaFileId)}/${action}`;
}

/** Blocks this file's release and starts looking for a replacement copy. */
export async function findAnotherCopy(mediaFileId: string, title: string): Promise<void> {
  const response = await send<{ ok?: boolean; error?: string }>(fileUrl(mediaFileId, "find-another"), {
    method: "POST",
    body: {},
  });
  if (response.error || !response.data?.ok)
    throw new Error(response.data?.error ?? `Could not look for another copy of ${title}. Try again.`);
}

/** Replaces the old copy with the verified new one. Throws PlaybackUncheckedError when Jellyfin can't be asked. */
export async function replaceOldCopy(mediaFileId: string, title: string, deleteAnyway = false, confirmCurrentFiles = false): Promise<void> {
  const response = await send<{ ok?: boolean }>(fileUrl(mediaFileId, "keep-new"), {
    method: "POST",
    body: { ...(deleteAnyway ? { deleteAnyway: true } : {}), ...(confirmCurrentFiles ? { confirmCurrentFiles: true } : {}) },
  });
  if (response.error || !response.data?.ok)
    throw deleteFailure(response.data, `Could not replace the old copy of ${title}. Try again.`);
}
