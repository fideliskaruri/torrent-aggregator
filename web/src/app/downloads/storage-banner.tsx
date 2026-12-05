import { useState } from "react";
import { Link } from "react-router";
import { HardDrive } from "lucide-react";
import { Button } from "@/components/ui/button";

import { useStorageRoots } from "@/components/settings/use-storage-roots";
import { StorageLocationDialog, type StorageDialogTarget } from "@/components/settings/storage-location-dialog";
import { CleanupSheet } from "@/components/settings/cleanup-sheet";

export function StorageBanner({ spaceBlocked = false }: { spaceBlocked?: boolean }) {
  const { roots, refresh, run } = useStorageRoots();
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [editing, setEditing] = useState<StorageDialogTarget | null>(null);
  const enabled = roots.filter((root) => root.enabled);
  if (!editing && !cleanupOpen && (enabled.length === 0 || !spaceBlocked && enabled.some((root) => root.status === "online"))) return null;

  const anyFull = enabled.some((root) => root.status === "full");
  const anyOffline = enabled.some((root) => root.status === "offline" || root.status === "review");
  const limitRoot = enabled.find((root) => root.capacityReason === "limit");
  const reserveRoot = enabled.find((root) => root.capacityReason === "reserve");
  const reasons = new Set(enabled.filter((root) => root.status === "full").map((root) => root.capacityReason));
  const adjustableRoot = limitRoot ?? reserveRoot ?? (spaceBlocked && reasons.size === 0 && enabled.length === 1 && enabled[0].online ? enabled[0] : undefined);
  const limitOnly = reasons.size === 1 && reasons.has("limit") && !anyOffline;
  const reserveOnly = reasons.size === 1 && reasons.has("reserve") && !anyOffline;
  const diskOnly = reasons.size === 1 && reasons.has("disk") && !anyOffline;
  const commitmentsOnly = reasons.size === 1 && reasons.has("commitments") && !anyOffline;
  const title = limitOnly ? "Your storage usage limit is reached" : reserveOnly ? "Your free-space reserve is reached"
    : diskOnly ? "Your drive is out of free space" : commitmentsOnly ? "Space is reserved for other downloads"
    : anyFull || spaceBlocked ? "Downloads need more storage space" : "No drive is connected";
  const detail = limitOnly ? "Your drive can still have free space. Increase Use at most to let TorrentFlow use more of it, or remove files from this library."
    : reserveOnly ? "Keep free is protecting reserved disk space. Lower it if you want to use that space, or free up disk space."
    : diskOnly ? "Free up disk space or add another storage location. Downloads resume when there is enough room."
    : commitmentsOnly ? "Other downloads have reserved the available space. Free up disk space or add another storage location."
    : anyFull || spaceBlocked ? "Check Storage settings for usage limits, free-space reserves and space reserved for other downloads. Free up disk space or add another location if needed."
    : "Downloads wait and pick up again by themselves when a drive is plugged back in.";

  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 sm:flex-row sm:items-center"
      data-storage-banner
    >
      <HardDrive className="hidden size-5 shrink-0 text-warning sm:block" aria-hidden />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {adjustableRoot ? <Button type="button" size="sm" onClick={() => setEditing({ mode: "edit", root: adjustableRoot })}>
          {limitRoot ? "Increase limit" : reserveRoot ? "Adjust reserve" : "Adjust storage"}
        </Button> : null}
        {anyFull ? (
          <Button type="button" size="sm" onClick={() => setCleanupOpen(true)}>
            Free up space
          </Button>
        ) : null}
        <Button asChild variant="outline" size="sm">
          <Link to="/settings#downloads">Storage settings</Link>
        </Button>
      </div>
      {editing ? <>
        <StorageLocationDialog target={editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void refresh(); }} run={run} />
      </> : null}
      {cleanupOpen ? (
        <CleanupSheet open onOpenChange={setCleanupOpen} onDeleted={() => void refresh()} />
      ) : null}
    </div>
  );
}
