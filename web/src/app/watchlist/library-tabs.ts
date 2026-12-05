/**
 * Shared media-type tab definitions used by Downloads media filter.
 */
export const LIBRARY_TABS = ["all", "movies", "series", "anime"] as const;
export type LibraryTab = (typeof LIBRARY_TABS)[number];

/** All is the default: an empty tab on arrival would look like an empty list. */
export const DEFAULT_LIBRARY_TAB: LibraryTab = "all";

export const LIBRARY_TAB_LABELS: Record<LibraryTab, string> = {
  all: "All",
  movies: "Movies",
  series: "Series",
  anime: "Anime",
};
