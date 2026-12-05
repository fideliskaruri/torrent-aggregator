/** Bound rendered cards, never the episode inventory or season totals. */
export const EPISODES_PER_WINDOW = 100;

export function episodeWindow<T extends { episode: number }>(episodes: readonly T[], requested: number) {
  const count = Math.max(1, Math.ceil(episodes.length / EPISODES_PER_WINDOW));
  const page = Math.min(count - 1, Math.max(0, Number.isFinite(requested) ? Math.floor(requested) : 0));
  const ranges = Array.from({ length: count }, (_, index) => {
    const first = episodes[index * EPISODES_PER_WINDOW]?.episode;
    const last = episodes[Math.min(episodes.length, (index + 1) * EPISODES_PER_WINDOW) - 1]?.episode;
    return { value: String(index), label: `Episodes ${first ?? 0}–${last ?? 0}` };
  });
  return { page, ranges, rows: episodes.slice(page * EPISODES_PER_WINDOW, (page + 1) * EPISODES_PER_WINDOW) };
}
