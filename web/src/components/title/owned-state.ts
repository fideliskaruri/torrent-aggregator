import { qualityLabel } from "@/lib/torrents/quality";
import type { MediaFileAvailability } from "@/lib/api/catalog-types";
import type { TitleOwned } from "./types";
import { titlePlayableMediaFileId } from "./title-download-state";

export interface OwnedAvailability {
  state: MediaFileAvailability;
  label: string;
  tone: "success" | "warning" | "danger";
  recovery: string | null;
}

/** One meaning for title, episode and existing label consumers; ownership is never erased. */
export function ownedAvailability(owned: TitleOwned | null | undefined): OwnedAvailability {
  const files = owned?.mediaFiles ?? [];
  if (titlePlayableMediaFileId(owned) !== null) {
    return { state: "available", label: "On device", tone: "success", recovery: null };
  }
  const reasons = files.map(file => file.availability ?? "unknown");
  if (reasons.includes("needs_review"))
    return { state: "needs_review", label: "Check storage location", tone: "warning",
      recovery: "Review this storage location in Settings. Your recorded copy is kept." };
  if (reasons.includes("drive_offline"))
    return { state: "drive_offline", label: "Drive offline", tone: "warning",
      recovery: "Reconnect its drive, then check the storage location in Settings." };
  if (reasons.includes("outside_locations"))
    return { state: "outside_locations", label: "Check storage location", tone: "warning",
      recovery: "This copy is outside your configured download locations. Review storage in Settings." };
  if (reasons.length > 0 && reasons.every(reason => reason === "missing"))
    return { state: "missing", label: "Files missing", tone: "danger",
      recovery: "The recorded files were confirmed missing. Check their storage location in Settings." };
  return { state: "unknown", label: "Availability unknown", tone: "warning",
    recovery: "File availability is not confirmed. Check its storage location in Settings." };
}

export function ownedLabel(owned: TitleOwned | null | undefined): string | null {
  if (!owned) return null;
  const quality = qualityLabel(owned.resolution);
  const { label } = ownedAvailability(owned);
  return quality ? `${label}, ${quality}` : label;
}
