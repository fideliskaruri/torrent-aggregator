import { Download, RotateCw, Search, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TfOpenFileButton } from "@/components/tf/open-file-button";
import { FIND_ANOTHER_SOURCE_LABEL } from "@/components/releases/find-another-source";
import { rowAttr, type TransferRowKind } from "./row-menu";
import type { OpenDownloadMode } from "@/lib/open-download";
import type { ClientTorrent, TorrentRowAction } from "./types";

export function DownloadRowActions({
  torrent,
  title,
  kind,
  busy,
  pending = false,
  canOpen,
  onAction,
  onOpenFile,
}: {
  torrent: ClientTorrent;
  title: string;
  kind: TransferRowKind;
  busy: boolean;
  pending?: boolean;
  canOpen: boolean;
  onAction: (action: TorrentRowAction, torrent: ClientTorrent) => void;
  onOpenFile: (torrent: ClientTorrent, mode: OpenDownloadMode) => void;
}) {
  return (
    <>
      {torrent.actions.downloadNow ? (
        <Button type="button" variant="secondary" size="sm" aria-disabled={pending || undefined} onClick={() => { if (!pending) onAction("force", torrent); }}
          aria-label={`Download ${title} now`} {...rowAttr(kind, "force-now")}>
          <Zap className="h-3.5 w-3.5" />Download now
        </Button>
      ) : null}
      {torrent.actions.resume && torrent.status === "paused" ? (
        <Button type="button" variant="default" size="sm" aria-disabled={pending || undefined} onClick={() => { if (!pending) onAction("resume", torrent); }}
          aria-label={`Resume ${title}`} {...rowAttr(kind, "resume")}>
          <Download className="h-3.5 w-3.5" />Resume
        </Button>
      ) : null}
      {torrent.actions.retry ? (
        <Button type="button" variant="secondary" size="sm" aria-disabled={pending || undefined} onClick={() => { if (!pending) onAction("retry-filing", torrent); }}
          aria-label={`Try ${title} again`} {...rowAttr(kind, "retry-filing")}>
          <RotateCw className="h-3.5 w-3.5" />Try again
        </Button>
      ) : null}
      {torrent.actions.findAnother ? (
        <Button type="button" variant="secondary" size="sm"
          aria-disabled={pending || undefined} onClick={() => { if (!pending) onAction("find-another-release", torrent); }}
          aria-label={`${FIND_ANOTHER_SOURCE_LABEL} for ${title}`} {...rowAttr(kind, "find-release")}>
          <Search className="h-3.5 w-3.5" />{FIND_ANOTHER_SOURCE_LABEL}
        </Button>
      ) : null}
      {canOpen ? <TfOpenFileButton name={title} busy={busy} onClick={() => onOpenFile(torrent, "open")} /> : null}
    </>
  );
}
