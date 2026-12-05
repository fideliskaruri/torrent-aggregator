/** Legacy catalog response shapes still referenced by search & browse types. */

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
