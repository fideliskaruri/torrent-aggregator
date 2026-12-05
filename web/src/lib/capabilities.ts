/**
 * What the signed-in person may do. TorrentFlow is single-user: whoever is
 * signed in is the owner, so every capability is on. Kept as a hook so screens
 * read one place instead of hardcoding `true`; callers may inline it over time.
 */
export interface Capabilities {
  /** Start, pause or pick torrents; quality choices; season/episode Download. */
  canDownload: boolean;
  /** Settings, automation, delete, Add to library. */
  canManage: boolean;
  /** File paths, open file or folder, raw release names. */
  canSeePaths: boolean;
  /** Live transfers: speed, peers, per-episode progress. */
  canSeeTransfers: boolean;
}

const OWNER: Capabilities = Object.freeze({
  canDownload: true,
  canManage: true,
  canSeePaths: true,
  canSeeTransfers: true,
});

export function useCapabilities(): Capabilities {
  return OWNER;
}
