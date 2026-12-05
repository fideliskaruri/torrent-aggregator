import { DownloadDialogs } from "./download-dialogs";
import { ClientSkeleton } from "./download-page-states";
import { DownloadAddPanel } from "./download-add-panel";
import { DownloadBulkActions } from "./download-bulk-actions";
import { DownloadClientError } from "./download-client-error";
import { DownloadFilters } from "./download-filters";
import { DownloadPageHeader } from "./download-page-header";
import { DownloadTransferList } from "./download-transfer-list";
import { StorageBanner } from "./storage-banner";
import { useDownloadsPage } from "./use-downloads-page";

export default function DownloadsPage() {
  const page = useDownloadsPage();
  if (page.loading && !page.authoritative && !page.torrents.length && !page.error && !page.hasDeleteTask) {
    return <ClientSkeleton visible={page.showLoading} />;
  }
  return (
    <div className="container-app max-w-5xl min-w-0 space-y-4 py-6 sm:py-8"
      data-downloads-state={page.error ? "error" : page.loading ? "loading" : "ready"}>
      <p className="sr-only" role="status" aria-live="polite">{page.announcement}</p>
      <DownloadPageHeader page={page} />
      <StorageBanner spaceBlocked={page.torrents.some((torrent) => torrent.state === "no_space") || page.wanted.rows.some((row) => row.state === "no_space")} />
      {page.error ? <DownloadClientError page={page} /> : null}
      {!page.error || page.torrents.length > 0 ? (
        <>
          <DownloadAddPanel page={page} />
        <DownloadFilters page={page}>
          <DownloadBulkActions page={page} />
          <DownloadTransferList page={page} />
        </DownloadFilters>
        </>
      ) : null}
      {(page.authoritative || page.hasDeleteTask || (!page.error || page.torrents.length > 0) && (page.openGroup || page.findAnotherTorrent || page.pendingDelete)) ? (
        <DownloadDialogs page={page} />
      ) : null}
    </div>
  );
}
