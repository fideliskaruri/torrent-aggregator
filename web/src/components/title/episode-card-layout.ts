import { cn } from "@/lib/utils";

// Rail card: a phone shows most of one card (the next peeks in), larger screens a fixed 340px card.
export const CARD_WIDTH = "w-[85%] shrink-0 snap-start sm:w-[400px]";

// The caption box under the thumbnail has one fixed height (taller on touch, where the description shows inline), so a card is the same size loading, loaded, with or without a badge.
export const CARD_CAPTION = "h-[4.5rem] overflow-hidden pointer-coarse:h-28";

export const CARD_ACTION_PILL = cn(
  "h-11 gap-1 rounded-full border-foreground/14 dark:border-foreground/14",
  "bg-background/86 text-foreground shadow-sm backdrop-blur-sm dark:bg-background/86",
  "hover:border-input hover:bg-background dark:hover:bg-background",
  "disabled:cursor-default disabled:opacity-100",
);

// Actions sit on the episode thumbnail: the primary action centered, the more-menu top-right, status chips bottom-left.
export const CARD_ACTION_SLOT =
  "pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-1 [&>*]:pointer-events-auto";

export const CARD_STATUS_SLOT =
  "pointer-events-none absolute bottom-2 right-2 z-10 flex items-center gap-1 [&>*]:pointer-events-auto";

// Top-left corner: the acquire action (Download / Pick) first, then the status badges. Stops short of the more-menu at the top-right.
export const CARD_CORNER_SLOT =
  "pointer-events-none absolute left-2 top-2 z-10 flex max-w-[calc(100%-4rem)] flex-wrap items-center gap-1.5 [&>*]:pointer-events-auto";
