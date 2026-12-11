import { Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/tf/confirm-dialog";
import { EpisodeList } from "./episode-list";
import { MoreLikeThis } from "./more-like-this";
import { LinkedRecords } from "./linked-records";
import { wantedRemoveDescription } from "@/components/wanted/wanted-actions";
import type { TitleContentViewModel } from "./use-title-content-view-model";

export function TitleSections({ model }: { model: TitleContentViewModel }) {
  const { payload, seasons, activeSeason, rows, allRows, truncated, episodeListState, refreshing, season, statusFor, activeSeasonGrabStatus, gated, onSeasonChange, requestSeasonGrab, requestAllSeasonsGrab, allSeasonsGrabbing, handleEpisodeListAction, caps, handleFindEpisodeSource, handlePickEpisodeRelease, handleWantedAction, removingEpisode, setRemovingEpisode, episodeName, workKey, removingBusy, confirmRemoveEpisode, similar, similarLoading, relatedRails, hint } = model;
  const hasBelowHero =
    payload.isSeries ||
    caps.canManage ||
    hint != null ||
    similar.length > 0 ||
    similarLoading ||
    Boolean(model.similarError) ||
    model.similarStale === true ||
    (model.similarSupported === true && model.similarComplete === false);
  return (
    <>
      {!hasBelowHero ? null : (
      <div className="container-app space-y-7 py-6 md:space-y-10 md:py-8">
        {payload.isSeries ? (
          <EpisodeList
            key={`episodes:${payload.workKey}`}
            jellyfinUrl={payload.jellyfin?.playUrl}
            onRetry={() => void model.refetchExtras()}
            seasons={seasons}
            season={activeSeason}
            episodes={rows}
            episodeTotal={allRows.length}
            truncated={truncated}
            loadState={episodeListState}
            busy={rows.length === 0 && refreshing && season != null && season !== payload.season}
            statusFor={statusFor}
            seasonGrabStatus={activeSeasonGrabStatus}
            gated={gated}
            onSeasonChange={onSeasonChange}
            onSeasonGrab={requestSeasonGrab}
            onAllSeasonsGrab={requestAllSeasonsGrab}
            allSeasonsGrabbing={allSeasonsGrabbing}
            onAction={handleEpisodeListAction}
            onFindAnother={caps.canDownload ? handleFindEpisodeSource : undefined}
            onPickRelease={caps.canDownload ? handlePickEpisodeRelease : undefined}
            onWantedAction={caps.canDownload ? handleWantedAction : undefined}
            onFilesChanged={caps.canManage ? model.onLibraryChanged : undefined}
            manualDownload={caps.canDownload ? {
              workKey: payload.workKey, title: payload.title, mediaType: payload.mediaType,
              year: payload.year, format: payload.format,
              preferredResolution: model.preferredResolution, onAccepted: model.onLibraryChanged,
            } : undefined}
          />

        ) : null}

        {removingEpisode ? (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setRemovingEpisode(null);
            }}
            contentData={{ "data-looking-remove-dialog": true }}
            confirmData={{ "data-looking-remove-confirm": true }}
            title={`Remove ${episodeName(removingEpisode.season, removingEpisode.episode)}?`}
            description={wantedRemoveDescription({ workKey, ...removingEpisode })}
            variant="destructive"
            busy={removingBusy}
            icon={<Trash2 className="h-3.5 w-3.5" />}
            confirmLabel="Remove"
            onConfirm={() => void confirmRemoveEpisode()}
          />
        ) : null}


        <MoreLikeThis
          key={`similar:${payload.workKey}`}
          items={similar}
          loading={similarLoading}
          error={model.similarError}
          stale={model.similarStale}
          supported={model.similarSupported}
          complete={model.similarComplete}
          onRetry={model.refetchExtras}
        />
        {relatedRails.map((rail) => (
          <MoreLikeThis key={`${rail.id}:${payload.workKey}`} heading={rail.title} items={rail.items} />
        ))}


        {caps.canManage ? <LinkedRecords workKey={payload.workKey} /> : null}

        {hint ? (
          <p className="text-[12px] text-subtle-foreground" data-library-hint>
            {hint}
          </p>
        ) : null}
      </div>
      )}
    </>
  );
}
