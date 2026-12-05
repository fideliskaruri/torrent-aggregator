import { isSeriesMediaType } from "@/lib/metadata/media-type";

export interface LibraryStateItem {
  mediaType: string;
  monitored?: boolean | null;
  cursorSeason?: number | null;
  cursorEpisode?: number | null;
  fromSeason?: number | null;
  ready?: boolean | null;
  libraryState?: "downloading" | "looking" | "downloaded" | "coming_up" | "idle" | StorageWaitState;
  libraryReason?: string | null;
  hasFiles?: boolean;
  ownedEpisodes?: number | null;
  airedEpisodes?: number | null;
  activeEpisodes?: number;
  nextReleaseAt?: string | null;
  lookingReason?: string | null;
  lookingSince?: string | null;
  updatedAt?: string;
}

export const LIBRARY_STATUSES = [
  "all",
  "coming_up",
  "looking",
  "downloading",
  "waiting",
  "downloaded",
] as const;

export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];
export type ItemLibraryStatus = Exclude<LibraryStatus, "all"> | "idle";

export const LIBRARY_STATUS_LABELS: Record<LibraryStatus, string> = {
  all: "All",
  coming_up: "Upcoming",
  looking: "Finding a copy",
  downloading: "Downloading",
  waiting: "Needs attention",
  downloaded: "On device",
};

/** A download held back by storage: its drive is unplugged, every drive is full, or the owner must act. */
export type StorageWaitState = "waiting_drive" | "no_space" | "needs_you";

const STORAGE_WAIT_LABELS: Record<StorageWaitState, string> = {
  waiting_drive: "Drive offline",
  no_space: "Needs space",
  needs_you: "Needs attention",
};

export function isStorageWait(state: string | null | undefined): state is StorageWaitState {
  return state === "waiting_drive" || state === "no_space" || state === "needs_you";
}

/** The storage hold on a title, labelled with the server's reason when it names the drive. */
export function libraryStorageWait(
  item: LibraryStateItem,
): { state: StorageWaitState; label: string; short: string } | null {
  const state = item.libraryState;
  if (!isStorageWait(state)) return null;
  const short = STORAGE_WAIT_LABELS[state];
  const reason = item.libraryReason?.trim();
  return { state, short, label: state === "needs_you" && reason ? `Needs you: ${reason}` : reason || short };
}

/** Storage holds stay visible separately from downloads that can currently progress. */
export function itemLibraryStatus(item: LibraryStateItem): ItemLibraryStatus {
  if (isStorageWait(item.libraryState)) return "waiting";
  if (item.libraryState) return item.libraryState;
  if (item.ready) return "downloaded";
  if (item.monitored) return "coming_up";
  return "idle";
}

export function libraryStatusCounts(
  items: readonly LibraryStateItem[],
): Record<LibraryStatus, number> {
  const counts: Record<LibraryStatus, number> = {
    all: items.length,
    coming_up: 0,
    looking: 0,
    downloading: 0,
    waiting: 0,
    downloaded: 0,
  };
  for (const item of items) {
    const status = itemLibraryStatus(item);
    if (status !== "idle" && status !== "downloaded") counts[status] += 1;
    if (item.hasFiles || item.ready) counts.downloaded += 1;
  }
  return counts;
}

export function itemMatchesLibraryStatus(
  item: LibraryStateItem,
  status: LibraryStatus,
): boolean {
  if (status === "all") return true;
  if (status === "downloaded") return Boolean(item.hasFiles || item.ready);
  return itemLibraryStatus(item) === status;
}

function dateLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  const date = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const includeYear = date.getFullYear() !== new Date().getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
  }).format(date);
}

function relativeDate(value: string): string | null {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const seconds = Math.round((timestamp - Date.now()) / 1000);
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
  ];
  const [unit, size] = units.find(([, secondsPerUnit]) => Math.abs(seconds) >= secondsPerUnit) ?? ["second", 1];
  return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(
    Math.round(seconds / size),
    unit,
  );
}

export function libraryStatusLine(item: LibraryStateItem): {
  text: string;
  title?: string;
} {
  const storage = libraryStorageWait(item);
  if (storage) return { text: storage.label };
  const status = itemLibraryStatus(item);
  const series = isSeriesMediaType(item.mediaType);

  if (status === "coming_up") {
    const date = dateLabel(item.nextReleaseAt);
    if (series) return { text: date ? `Next episode ${date}` : "Waiting for new episodes" };
    return { text: date ? `Out ${date}` : "Date not announced" };
  }
  if (status === "looking") {
    const since = item.lookingSince ? relativeDate(item.lookingSince) : null;
    return {
      text: `Looking for a copy${since ? ` since ${since}` : ""}`,
      ...(item.lookingReason ? { title: item.lookingReason } : {}),
    };
  }
  if (status === "downloading") {
    const count = item.activeEpisodes ?? 0;
    return {
      text: series && count > 1 ? `Downloading ${count} episodes` : "Downloading",
    };
  }
  if (status === "downloaded") {
    if (series && item.ownedEpisodes != null && item.airedEpisodes != null) {
      return { text: `${item.ownedEpisodes} of ${item.airedEpisodes} episodes` };
    }
    return { text: "Downloaded" };
  }
  return { text: "Not following" };
}

function releaseTimestamp(item: LibraryStateItem): number {
  const value = item.nextReleaseAt;
  if (!value) return Number.POSITIVE_INFINITY;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : Number.POSITIVE_INFINITY;
}

export function sortLibraryItems<T extends LibraryStateItem>(items: readonly T[]): T[] {
  const rank: Record<ItemLibraryStatus, number> = {
    downloading: 0,
    waiting: 0,
    looking: 1,
    coming_up: 2,
    downloaded: 3,
    idle: 4,
  };
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      const leftStatus = itemLibraryStatus(left.item);
      const rightStatus = itemLibraryStatus(right.item);
      const statusOrder = rank[leftStatus] - rank[rightStatus];
      if (statusOrder) return statusOrder;
      if (leftStatus === "coming_up") {
        const dateOrder = releaseTimestamp(left.item) - releaseTimestamp(right.item);
        if (dateOrder) return dateOrder;
      }
      if (leftStatus === "downloaded") {
        const leftUpdated = Date.parse(left.item.updatedAt ?? "");
        const rightUpdated = Date.parse(right.item.updatedAt ?? "");
        const leftHasDate = Number.isFinite(leftUpdated);
        const rightHasDate = Number.isFinite(rightUpdated);
        if (leftHasDate !== rightHasDate) return leftHasDate ? -1 : 1;
        if (leftHasDate && rightHasDate && leftUpdated !== rightUpdated) {
          return rightUpdated - leftUpdated;
        }
      }
      return left.index - right.index;
    })
    .map(({ item }) => item);
}

export function libraryPageSummary(items: readonly LibraryStateItem[]): string {
  const counts = libraryStatusCounts(items);
  return [
    `${items.length} ${items.length === 1 ? "title" : "titles"}`,
    counts.downloaded > 0 ? `${counts.downloaded} ready` : null,
    counts.downloading > 0 ? `${counts.downloading} downloading` : null,
    counts.looking > 0 ? `${counts.looking} looking` : null,
    counts.waiting > 0 ? `${counts.waiting} waiting` : null,
    counts.coming_up > 0 ? `${counts.coming_up} coming up` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function automationStateCopy(minutes: number | null): string {
  if (minutes == null) return "Checking schedule…";
  if (minutes <= 0) return "New episodes won't download automatically";
  return "Automatic checks follow each title's schedule";
}
