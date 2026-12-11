import { cn } from "@/lib/utils";

export const CARD_WIDTH = "w-full";

export const CARD_ACTION_PILL = cn(
  "h-11 md:h-9 pointer-coarse:h-11 gap-1.5 rounded-[9px] border-transparent",
  "bg-transparent text-muted-foreground shadow-none",
  "hover:bg-accent hover:text-foreground",
  "disabled:cursor-default disabled:opacity-50",
);

// Actions sit on the episode thumbnail: the primary action centered, the more-menu top-right, status chips bottom-left.
export const CARD_ACTION_SLOT =
  "pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-1 [&>*]:pointer-events-auto";

export const CARD_STATUS_SLOT =
  "pointer-events-none absolute bottom-2 left-2 z-10 flex items-center gap-1 [&>*]:pointer-events-auto";

export const CARD_OVERLAY_BUTTON =
  "rounded-full bg-black/60 text-foreground ring-1 ring-white/20 backdrop-blur-sm hover:bg-black/75 hover:text-foreground";
