import { useState } from "react";
import type { TitleContentViewModel } from "./use-title-content-view-model";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { GenreChips, HeroMetaList } from "./title-hero-meta";

export function TitleHeroDetails({ model }: { model: TitleContentViewModel }) {
  const { payload, extras, heroExtrasPending, genres, metaListPresent, releaseDate } = model;
  const [expanded, setExpanded] = useState(false);
  const overview = (payload.overview ?? extras?.overview)?.trim() || null;
  const canExpand = overview != null && overview.length > 260;
  return (
            <div className="min-w-0 flex flex-col gap-4 md:col-start-2 md:flex-row md:gap-6">

                <div className="min-w-0 flex-1 md:max-w-2xl md:min-h-[9.40625rem]">
                  {overview ? (
                    <div>
                      <p
                        data-title-overview
                        className={cn(
                          "text-body max-w-xl",
                          !expanded && "line-clamp-5",
                        )}
                      >
                        {overview}
                      </p>
                      {canExpand ? (
                        <button
                          type="button"
                          data-title-overview-toggle
                          onClick={() => setExpanded((v) => !v)}
                          className="mt-1 text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                        >
                          {expanded ? "Show less" : "Read more"}
                        </button>
                      ) : null}
                    </div>
                  ) : heroExtrasPending ? (
                    <div aria-hidden data-title-overview-placeholder className="max-w-xl">
                      <div className="text-body">
                        {["w-full", "w-full", "w-11/12", "w-full", "w-2/3"].map((width, i) => (
                          <div key={i} className="flex h-lh items-center">
                            <Skeleton className={cn("h-3 rounded", width)} />
                          </div>
                        ))}
                      </div>
                      <div className="mt-4 flex gap-2">
                        <Skeleton className="h-[1.625rem] w-16 rounded-full" />
                        <Skeleton className="h-[1.625rem] w-20 rounded-full" />
                        <Skeleton className="h-[1.625rem] w-14 rounded-full" />
                      </div>
                    </div>
                  ) : null}

                  {heroExtrasPending && genres.length === 0 && overview ? (
                    <div aria-hidden className="mt-4 flex gap-2" data-title-genres-placeholder>
                      <Skeleton className="h-[1.625rem] w-16 rounded-full" />
                      <Skeleton className="h-[1.625rem] w-20 rounded-full" />
                      <Skeleton className="h-[1.625rem] w-14 rounded-full" />
                    </div>
                  ) : (
                    <GenreChips genres={genres} />
                  )}
                </div>

                {metaListPresent ? (
                  <div className="w-full md:w-[220px] md:shrink-0">
                    <HeroMetaList
                      originalLanguage={extras?.originalLanguage ?? null}
                      releaseDate={releaseDate}
                      certification={extras?.certification ?? null}
                      directors={!payload.isSeries ? extras?.directors : undefined}
                      cast={!payload.isSeries ? extras?.cast : undefined}
                    />
                  </div>
                ) : heroExtrasPending ? (
                  <div aria-hidden className="grid w-full gap-y-2 text-[13px] md:w-[220px] md:shrink-0">
                    {["w-40", "w-48", "w-32"].map((width) => (
                      <div key={width} className="flex h-lh items-center">
                        <Skeleton className={cn("h-3 rounded", width)} />
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
  );
}
