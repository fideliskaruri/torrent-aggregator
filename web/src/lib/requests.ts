/** The few shapes that outlived the retired requests feature (library list + title request state). */

export type RequestStatus =
  | "pending"
  | "approved"
  | "downloading"
  | "available"
  | "declined"
  | "fulfilled"
  | "partial"
  | "failed"
  | "cancelled";

export type RequestProvider = "tmdb" | "anilist" | "tvmaze" | "cinemeta" | "itunes";

export interface RequestState {
  inLibrary: boolean;
  requestStatus: RequestStatus | null;
  requestId: string | null;
  availableSeasons?: number[];
  requestDone?: number;
  requestTotal?: number;
  requestAiring?: boolean;
}

export interface RequesterLibraryTitle {
  key: string;
  title: string;
  year: number | null;
  mediaType: string;
  posterUrl: string | null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function int(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

export function parseLibrary(json: unknown): RequesterLibraryTitle[] {
  const body = (json ?? {}) as { titles?: unknown };
  const rows = Array.isArray(body.titles) ? body.titles : [];
  return rows.flatMap((row): RequesterLibraryTitle[] => {
    const record = (row ?? {}) as Record<string, unknown>;
    const key = str(record.key);
    const title = str(record.title);
    if (!key || !title) return [];
    return [{
      key,
      title,
      year: int(record.year),
      mediaType: str(record.mediaType) ?? "",
      posterUrl: str(record.posterUrl),
    }];
  });
}
