import type { MediaInspectionSummary } from "@/lib/api/catalog-types";
import type { ReleasePickTarget } from "./release-picker-store";

/** Uses the server's designated copy, never a guessed first file or transfer percentage. */
export function completedSourceMediaFileId(
  owned: (MediaInspectionSummary & { mediaFileId?: string | null }) | null | undefined,
): string | null {
  if (!owned?.mediaFileId || owned.mediaFiles?.some(file => file.replacement != null)) return null;
  const file = owned.mediaFiles?.find(file => file.mediaFileId === owned.mediaFileId);
  return file?.present === true ? file.mediaFileId : null;
}

/** A transfer row has no designated copy; only one exact present file is unambiguous. */
export function singleCompletedSourceMediaFileId(owned: MediaInspectionSummary): string | null {
  if (owned.mediaFiles?.length !== 1) return null;
  const file = owned.mediaFiles[0];
  return file.present === true && file.replacement == null ? file.mediaFileId : null;
}

/** Shared Downloads menu/command gate: no season aggregate or multi-copy guessing. */
export function completedDownloadSourceTarget(row: MediaInspectionSummary & {
  status: string; filesMissing?: boolean; packed?: boolean; workKey?: string | null;
  workTitle?: string | null; name: string; isSeries: boolean;
  season?: number | null; episode?: number | null;
}): ReleasePickTarget | null {
  if (row.status !== "ready" || row.filesMissing || row.packed || !row.workKey) return null;
  if (row.isSeries && (row.season == null || !Number.isInteger(row.season) || row.season < 1 ||
      row.episode == null || !Number.isInteger(row.episode) || row.episode < 1)) return null;
  if (!row.isSeries && (row.season != null || row.episode != null)) return null;
  const replaceMediaFileId = singleCompletedSourceMediaFileId(row);
  return replaceMediaFileId ? { workKey: row.workKey, title: row.workTitle || row.name,
    season: row.isSeries ? row.season : null, episode: row.isSeries ? row.episode : null,
    replaceMediaFileId } : null;
}
