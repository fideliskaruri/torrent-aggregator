import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingGlyph } from "@/components/ui/loading";
import { ConfirmDialog } from "@/components/tf/confirm-dialog";
import { CurrentFilesConsent, useCurrentFilesConsent } from "@/components/tf/current-files-consent";
import { openReleasePicker } from "@/components/releases/release-picker-store";
import { SeriesDownloadDialog } from "./series-download-dialog";
import { downloadTitleHref } from "./download-links";
import { transferLabel, transfersLabel } from "./release-display";
import type { useDownloadsPage } from "./use-downloads-page";

type Model = ReturnType<typeof useDownloadsPage>;

export function DownloadDialogs({ page }: { page: Model }) {
  const selectionKey = page.pendingDelete ? String(page.deletePrompt?.generation) : null;
  const [confirmCurrentFiles, setConfirmCurrentFiles] = useCurrentFilesConsent(selectionKey);
  const retryMode = page.deletePrompt?.mode;
  return (
    <>
      {page.openGroup ? (
        <SeriesDownloadDialog group={page.openGroup} open
          onOpenChange={(next) => { if (!next) page.closeSeriesDialog(); }}
          titleHref={downloadTitleHref(page.openGroup.torrents[0])}
          selectedSeasonKey={page.selectedSeasonKey} onSelectSeason={page.setSelectedSeasonKey}
          pendingActions={page.pendingActions} selected={page.selected} onToggleSelect={page.toggleSelect}
          onToggleManySelect={page.toggleGroupSelect} highlightedTransferId={page.linkedTransferId}
          openingHash={page.openingHash}
          onAction={(act, torrent) => void page.action(act, torrent)}
          onActionMany={(act, rows) => void page.actionMany(act, rows)}
          onOpenFolder={(torrent) => void page.openDownloadFolder(torrent)}
          onOpenFile={(torrent, mode) => void page.openFinishedFile(torrent, mode)}
          onCopyPath={page.copyFolderPath} onCopyMagnet={(torrent) => void page.copyMagnet(torrent)}
          onDeleteRequest={page.openDeleteDialog}
          wantedGroups={page.wantedByWorkKey.get(page.openGroup.key) ?? []}
          wantedState={page.wanted} />
      ) : null}
      {page.findAnotherTorrent ? (
        <ConfirmDialog open onOpenChange={(open) => {
          if (!open && !page.findingAnother) page.setFindAnotherTorrent(null);
        }}
          title={page.findAnotherTorrent.packed && page.findAnotherTorrent.season != null
            ? `Find another source for ${page.findAnotherTorrent.workTitle ?? "this show"} Season ${String(page.findAnotherTorrent.season).padStart(2, "0")}?`
            : `Find another source for ${transferLabel(page.findAnotherTorrent)}?`}
          description={page.findAnotherTorrent.packed
            ? "This source is a season pack. Every episode downloading from it will search again, and their partial files will be removed."
            : "The current download and its partial files will be removed. TorrentFlow will search again."}
          variant="destructive" busy={page.findingAnother} confirmLabel="Pick best source"
          confirmData={{ "data-find-another-confirm": true }}
          onConfirm={() => void page.confirmFindAnother()}
          secondaryAction={page.findAnotherTorrent.workKey ? (
            <Button type="button" variant="outline" disabled={page.findingAnother}
              className="max-md:min-h-11 pointer-coarse:min-h-11"
              data-find-another-pick
              onClick={() => {
                const torrent = page.findAnotherTorrent;
                if (!torrent?.workKey) return;
                page.setFindAnotherTorrent(null);
                openReleasePicker({
                  workKey: torrent.workKey,
                  title: torrent.workTitle ?? transferLabel(torrent),
                  season: torrent.season,
                  episode: torrent.packed ? null : torrent.episode,
                  replaceTransferId: torrent.transferId,
                  onPicked: () => void page.load(),
                });
              }}>
              Pick my own
            </Button>
          ) : null} />
      ) : null}
      <ConfirmDialog open={!!page.pendingDelete}
        onOpenChange={(open) => { if (!open) page.setPendingDelete(null); }}
        contentData={{ "data-delete-dialog": true }} cancelData={{ "data-delete-cancel": true }}
        confirmData={retryMode === false ? { "data-delete-keep-files": true } : { "data-delete-with-files": true }}
        title={page.pendingDelete ? `${retryMode === false ? "Remove" : "Delete"} ${transfersLabel(page.pendingDelete)}?` : "Delete download?"}
        variant={retryMode === false ? "default" : "destructive"} busy={page.deleting} icon={<Trash2 className="h-3.5 w-3.5" />}
        confirmBusy={page.deleteAction === (retryMode === false ? "keep-files" : "delete-files")}
        confirmLabel={retryMode === false ? "Remove, keep files" : "Delete with files"} onConfirm={() => void page.confirmDelete(retryMode !== false, confirmCurrentFiles)}
        secondaryAction={
          retryMode === undefined ? <Button type="button" variant="outline" disabled={page.deleting}
            aria-busy={page.deleteAction === "keep-files"}
            onClick={() => void page.confirmDelete(false)}
            className="max-md:min-h-11 pointer-coarse:min-h-11" data-delete-keep-files>
            {page.deleteAction === "keep-files" ? <LoadingGlyph className="h-3.5 w-3.5" /> : null}
            Remove, keep files
          </Button> : null
        }
        description={(
          <>
            <p>This removes {page.pendingDelete && page.pendingDelete.length > 1 ? "them" : "it"} from your downloads.</p>
            {page.pendingDelete?.[0] ? (
              <div className="space-y-1 rounded-lg border border-border bg-muted p-3">
                <p className="line-clamp-2 text-sm font-medium text-foreground">
                  {page.pendingDelete.length === 1 ? page.pendingDelete[0].name
                    : `${transferLabel(page.pendingDelete[0])} and ${page.pendingDelete.length - 1} more`}
                </p>
                {page.pendingDelete[0].savePath ? (
                  <p className="break-all text-[12px] font-mono text-subtle-foreground">
                    {page.displayPath(page.pendingDelete[0].savePath)}
                  </p>
                ) : null}
              </div>
            ) : null}
            {retryMode !== false && <p className="text-[13px] text-muted-foreground">
              <strong className="font-medium text-destructive">Delete with files</strong> also removes the downloaded data from your disk. This cannot be undone.
            </p>}
          </>
        )}>
        {retryMode !== false && page.pendingDelete?.some((row) => row.status === "ready") &&
          <CurrentFilesConsent checked={confirmCurrentFiles} onCheckedChange={setConfirmCurrentFiles} disabled={page.deleting} />}
      </ConfirmDialog>
    </>
  );
}
