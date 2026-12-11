import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { TitleCardSkeleton } from "./title-card";
import { GRID, RAIL_HEADING } from "./rail-layout";

export function RailSkeleton({ cards = 6 }: { cards?: number }) {
  return (
    <section className="py-4 sm:py-5" aria-hidden>
      {/* Same line box as the real heading (RAIL_HEADING text size/leading), so the rail does not move when it loads. */}
      <div className={cn(RAIL_HEADING, "mb-2.5")}><Skeleton className="inline-block h-3.5 w-40 rounded align-middle" /></div>
      <ul className="flex gap-2.5 overflow-hidden sm:gap-3">
        {Array.from({ length: cards }, (_, index) => (
          <TitleCardSkeleton key={index} />
        ))}
      </ul>
    </section>
  );
}

export function RailGridSkeleton({ cards = 12 }: { cards?: number }) {
  return (
    <section className="py-4 sm:py-5" aria-hidden>
      <div className={cn(RAIL_HEADING, "mb-3")}><Skeleton className="inline-block h-3.5 w-40 rounded align-middle" /></div>
      <ul className={cn(GRID, "overflow-hidden")}>
        {Array.from({ length: cards }, (_, index) => (
          <TitleCardSkeleton key={index} layout="grid" />
        ))}
      </ul>
    </section>
  );
}
