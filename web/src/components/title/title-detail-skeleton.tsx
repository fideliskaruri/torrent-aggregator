import { Skeleton } from "@/components/ui/skeleton";

export interface TitleDetailSkeletonProps {
  mediaType?: string | null;
  format?: string | null;
  seriesHint?: string | null;
}

function isMovieHint(props: TitleDetailSkeletonProps): boolean {
  if (props.seriesHint === "1") return false;
  const rawType =
    props.mediaType ??
    (typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("type")
      : null);
  const type = rawType?.trim().toLowerCase();
  const format = props.format?.trim().toLowerCase();
  return (
    type === "movie" ||
    type === "movies" ||
    type === "film" ||
    type === "films" ||
    format === "movie"
  );
}

export function TitleDetailSkeleton(props: TitleDetailSkeletonProps = {}) {
  const isMovie = isMovieHint(props);
  return (
    <div aria-hidden="true" data-title-skeleton={isMovie ? "movie" : "series"}>
      <div className="border-b border-border bg-card">
        <div className="container-app">
          <div className="grid grid-cols-1 items-start gap-x-4 gap-y-5 py-5 sm:py-6 md:grid-cols-[168px_minmax(0,40rem)] md:gap-x-6 md:pt-6 md:pb-10 lg:grid-cols-[196px_minmax(0,44rem)]">
            <div className="w-[104px] shrink-0 self-start sm:w-[120px] md:row-span-2 md:w-[168px] lg:w-[196px]">
              <Skeleton className="aspect-[2/3] w-full rounded-lg" />
            </div>
            <div className="min-w-0 flex-1">
              <Skeleton className="h-9 w-3/4 max-w-[26rem] rounded" />
              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <Skeleton className="h-7 w-24 rounded-full" />
                <Skeleton className="h-4 w-28 rounded" />
              </div>
              <div className="mt-4 flex flex-nowrap items-center gap-2 md:mt-5">
                <Skeleton className="h-11 flex-1 rounded-lg md:w-40 md:flex-none" />
                <Skeleton className="size-11 shrink-0 rounded-lg" />
              </div>
            </div>
            <div className="min-w-0 flex flex-col gap-4 md:col-start-2 md:flex-row md:gap-6">
              <div className="min-w-0 flex-1 space-y-2 md:max-w-2xl">
                <Skeleton className="h-3.5 w-full rounded" />
                <Skeleton className="h-3.5 w-11/12 rounded" />
                <Skeleton className="h-3.5 w-4/5 rounded" />
                <div className="flex gap-2 pt-2">
                  <Skeleton className="h-6 w-16 rounded-full" />
                  <Skeleton className="h-6 w-20 rounded-full" />
                  <Skeleton className="h-6 w-14 rounded-full" />
                </div>
              </div>
              <div className="grid w-full gap-y-2 md:w-[200px] md:shrink-0">
                <Skeleton className="h-3.5 w-40 rounded" />
                <Skeleton className="h-3.5 w-44 rounded" />
                <Skeleton className="h-3.5 w-32 rounded" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {isMovie ? (
        <div className="container-app space-y-6 py-6 md:py-8">
          <Skeleton className="h-5 w-32 rounded" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="aspect-[2/3] w-full rounded-lg" />
                <Skeleton className="h-3 w-3/4 rounded" />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="container-app py-6 md:py-8">
          <div className="flex items-center gap-3">
            <Skeleton className="h-6 w-24 rounded" />
            <Skeleton className="h-9 w-28 rounded-md" />
          </div>
          <div className="mt-3 grid grid-cols-1 border-t border-white/[0.07] md:grid-cols-2 md:gap-x-7">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center gap-3 border-b border-white/[0.07] py-3.5 px-1">
                <Skeleton className="aspect-video w-24 shrink-0 rounded-md sm:w-28" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-3/4 rounded" />
                  <Skeleton className="h-3 w-1/2 rounded" />
                </div>
                <Skeleton className="size-9 shrink-0 rounded-lg" />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
