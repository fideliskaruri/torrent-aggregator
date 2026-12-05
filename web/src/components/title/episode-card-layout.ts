import { cn } from "@/lib/utils";

export const CARD_WIDTH = "w-full";

export const CARD_ACTION_PILL = cn(
  "h-11 md:h-9 pointer-coarse:h-11 gap-1.5 rounded-[9px] border-transparent",
  "bg-transparent text-muted-foreground shadow-none",
  "hover:bg-accent hover:text-foreground",
  "disabled:cursor-default disabled:opacity-50",
);

export const CARD_ACTION_SLOT =
  "flex shrink-0 items-center justify-end gap-1";
