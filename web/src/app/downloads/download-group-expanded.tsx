import { useMemo } from "react";
import { Link } from "react-router";
import { ArrowUpRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FIND_ANOTHER_SOURCE_LABEL } from "@/components/releases/find-another-source";
import type { WantedRow } from "@/components/wanted/wanted-actions";
import { formatEpisodeNumber, formatSeasonLabel } from "@/lib/library/cursor";
import type { OpenDownloadMode } from "@/lib/open-download";
import {
  seasonBucketKey,
  type SeasonBucket,
  type SeriesGroup,
  type StatusCounts,
} from "./grouping";
import { releaseDisplayFacts } from "./release-display";
import { DownloadTransferRow } from "./download-transfer-row";
import { SearchingBadge } from "./searching-badge";
import { WantedMenuActions } from "./wanted-menu-actions";
import { wantedRowLabel, type WantedGroup } from "./wanted-groups";
import type { ClientTorrent, TorrentRowAction } from "./types";
import type { useDownloads } from "./use-downloads";

type WantedState = ReturnType<typeof useDownloads>["wanted"];

interface WantedEpisodeRow {
  key: string;
  season: number | null;
  episode: number | null;
  row: WantedRow;
  group: WantedGroup;
}

type EpisodeListItem =
  | { kind: "download"; key: string; episode: number | null; torrent: ClientTorrent }
  | { kind: "wanted"; key: string; episode: number | null; item: WantedEpisodeRow };

export interface DownloadGroupExpandedProps {
  id: string;
  group: SeriesGroup<ClientTorrent>;
  titleHref: string | null;
  pendingActions: Record<string, string>;
  selected: Set<string>;
  highlightedTransferId: string | null;
  openingHash: string | null;
  onToggleSelect: (transferId: string, additive: boolean) => void;
  onAction: (act: TorrentRowAction, torrent: ClientTorrent) => void;
  onOpenFolder: (torrent: ClientTorrent) => void;
  onOpenFile: (torrent: ClientTorrent, mode: OpenDownloadMode) => void;
  onCopyPath: (torrent: ClientTorrent) => void;
  onCopyMagnet: (torrent: ClientTorrent) => void;
  onDeleteRequest: (torrents: ClientTorrent[]) => void;
  wantedGroups: readonly WantedGroup[];
  wantedState: WantedState;
}

function episodeLabel(torrent: ClientTorrent) {
  return torrent.episode != null
    ? `E${formatEpisodeNumber(torrent.episode)}`
    : releaseDisplayFacts(torrent).title;
}

function seasonCountSummary(counts: StatusCounts, wantedCount: number): string {
  const parts: string[] = [];
  if (counts.total > 0) {
    parts.push(
      counts.done === counts.total
        ? `${counts.done} ready`
        : `${counts.done}/${counts.total} ready`,
    );
  }
  if (wantedCount > 0) {
    parts.push(`${wantedCount} searching`);
  }
  return parts.join(" · ");
}

function wantedEpisodeRows(groups: readonly WantedGroup[]): WantedEpisodeRow[] {
  return groups.flatMap((group) => {
    const rows = group.season == null ? group.rows.slice(0, 1) : group.rows;
    return rows.map((row) => {
      const season = row.season ?? null;
      const episode = row.episode ?? null;
      const label = season == null ? null : wantedRowLabel(row);
      const rowGroup: WantedGroup = {
        ...group,
        key: `${group.key}|${episode ?? "season"}`,
        title: season == null ? group.title : group.name,
        season,
        episode,
        label,
        statusLabel: row.statusLabel,
        looking: row.looking,
        nextAttemptAt: row.nextAttemptAt ?? null,
        rows: [row],
      };
      return { key: rowGroup.key, season, episode, row, group: rowGroup };
    });
  });
}

function expandedSeasonBuckets(
  group: SeriesGroup<ClientTorrent>,
  wantedRows: readonly WantedEpisodeRow[],
): SeasonBucket<ClientTorrent>[] {
  const seasons = [...group.seasons];
  for (const season of new Set(wantedRows.map((item) => item.season).filter(
    (value): value is number => value != null,
  ))) {
    if (seasons.some((bucket) => bucket.season === season)) continue;
    seasons.push({
      season,
      key: seasonBucketKey(group.key, season),
      label: `Season ${formatSeasonLabel(season).slice(1)}`,
      entries: [],
      progress: 0,
      sizeBytes: 0,
      dlspeed: 0,
      upspeed: 0,
      eta: null,
      status: "waiting",
      statusLabel: "Looking",
      counts: { total: 0, downloading: 0, queued: 0, waiting: 0, paused: 0, done: 0, error: 0 },
    });
  }
  return seasons.sort((a, b) =>
    a.season == null ? 1 : b.season == null ? -1 : a.season - b.season);
}

function WantedEpisodeRowCard({ item, wanted }: { item: WantedEpisodeRow; wanted: WantedState }) {
  const label = item.season == null ? item.group.title
    : item.episode != null ? `E${formatEpisodeNumber(item.episode)}` : wantedRowLabel(item.row);
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 border-b border-white/[0.07] px-1.5 py-3 transition-colors hover:bg-white/[0.025]"
      data-wanted-episode-row={item.key}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 font-mono text-[13px] font-medium tabular-nums text-foreground">
          {label}
        </span>
        <SearchingBadge groups={[item.group]} label="Looking" />
      </div>
      <div className="shrink-0">
        <WantedMenuActions groups={[item.group]} onChanged={wanted.reload} setRows={wanted.setRows}
          label={`More actions for ${label}`} triggerProps={{ "data-wanted-episode-actions": "" }} />
      </div>
    </div>
  );
}

export function DownloadGroupExpanded({
  id,
  group,
  titleHref,
  pendingActions,
  selected,
  highlightedTransferId,
  openingHash,
  onToggleSelect,
  onAction,
  onOpenFolder,
  onOpenFile,
  onCopyPath,
  onCopyMagnet,
  onDeleteRequest,
  wantedGroups,
  wantedState,
}: DownloadGroupExpandedProps) {
  const wantedRows = useMemo(() => wantedEpisodeRows(wantedGroups), [wantedGroups]);
  const seasons = useMemo(() => expandedSeasonBuckets(group, wantedRows), [group, wantedRows]);
  const showLevelWanted = useMemo(
    () => wantedRows.filter((item) => item.season == null),
    [wantedRows],
  );

  return (
    <div
      id={id}
      data-group-expanded={group.key}
      className="space-y-4 border-t border-white/[0.07] bg-white/[0.015] px-3 py-3 sm:pl-11 sm:pr-4"
    >
      {titleHref ? (
        <div className="flex items-center justify-between gap-2">
          <Button asChild variant="ghost" size="sm" className="-ml-2 h-8 px-2 text-xs text-muted-foreground hover:text-foreground">
            <Link to={titleHref} data-group-title-link>
              Open title
              <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
          </Button>
        </div>
      ) : null}

      {showLevelWanted.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 md:gap-x-7">
          {showLevelWanted.map((item) => (
            <WantedEpisodeRowCard key={item.key} item={item} wanted={wantedState} />
          ))}
        </div>
      ) : null}

      {seasons.map((season) => {
        const seasonWanted = wantedRows.filter((item) => item.season != null && item.season === season.season);
        const packHashes = [
          ...new Set(
            season.entries
              .filter((torrent) => torrent.packed && torrent.actions.findAnother)
              .map((torrent) => torrent.hash),
          ),
        ];
        const packHash = packHashes.length === 1 ? packHashes[0] : null;
        const seasonPack = packHash != null
          ? season.entries.find((torrent) => torrent.hash === packHash) ?? null
          : null;
        const episodeItems: EpisodeListItem[] = [
          ...season.entries.map((torrent) => ({
            kind: "download" as const,
            key: torrent.transferId,
            episode: torrent.episode ?? null,
            torrent,
          })),
          ...seasonWanted.map((item) => ({
            kind: "wanted" as const,
            key: item.key,
            episode: item.episode,
            item,
          })),
        ].sort((a, b) =>
          (a.episode ?? (a.kind === "wanted" ? -1 : Number.MAX_SAFE_INTEGER)) -
            (b.episode ?? (b.kind === "wanted" ? -1 : Number.MAX_SAFE_INTEGER)) ||
          a.key.localeCompare(b.key));
        const summary = seasonCountSummary(season.counts, seasonWanted.length);

        return (
          <section key={season.key} className="space-y-2" data-season-section={season.key}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums">
                <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
                  {season.label}
                </h3>
                {summary ? <span className="text-subtle-foreground">{summary}</span> : null}
                {season.counts.error > 0 ? (
                  <span className="font-medium text-destructive">
                    {season.counts.error} failed
                  </span>
                ) : null}
              </div>
              {seasonPack ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-season-find-release
                  aria-label={`Find another source for ${season.label}`}
                  aria-disabled={Boolean(pendingActions[seasonPack.transferId])}
                  onClick={() => {
                    if (!pendingActions[seasonPack.transferId]) {
                      onAction("find-another-release", seasonPack);
                    }
                  }}
                >
                  <Search className="h-3.5 w-3.5" />
                  {FIND_ANOTHER_SOURCE_LABEL}
                </Button>
              ) : null}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 md:gap-x-7">
              {episodeItems.map((item) => item.kind === "wanted" ? (
                <WantedEpisodeRowCard key={item.key} item={item.item} wanted={wantedState} />
              ) : (
                <DownloadTransferRow
                  key={item.key}
                  torrent={seasonPack?.hash === item.torrent.hash
                    ? {
                      ...item.torrent,
                      actions: { ...item.torrent.actions, findAnother: false },
                    }
                    : item.torrent}
                  pendingAction={pendingActions[item.torrent.transferId]}
                  kind="episode"
                  title={episodeLabel(item.torrent)}
                  isSelected={selected.has(item.torrent.transferId)}
                  highlighted={item.torrent.transferId === highlightedTransferId}
                  openingHash={openingHash}
                  onToggleSelect={onToggleSelect}
                  onAction={onAction}
                  onOpenFolder={onOpenFolder}
                  onOpenFile={onOpenFile}
                  onCopyPath={onCopyPath}
                  onCopyMagnet={onCopyMagnet}
                  onDeleteRequest={onDeleteRequest}
                  wantedGroups={[]}
                  wantedState={wantedState}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
