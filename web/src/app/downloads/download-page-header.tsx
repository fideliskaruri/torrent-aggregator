import { Link } from "react-router";
import { Pause, Play, RefreshCw, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useContextPanels } from "@/components/layout/context-panels";
import { LoadingGlyph } from "@/components/ui/loading";
import { pauseResumeTargets } from "./release-display";
import { MaxActiveDownloadsControl } from "@/components/settings/max-active-downloads";
import { TfPageHeader } from "@/components/tf/page-header";
import { formatSpeed } from "@/lib/format";
import { cn } from "@/lib/utils";
import { needsAttentionLabel } from "./status-rollup";
import type { StatusFilter } from "./use-downloads-page-state";
import type { useDownloadsPage } from "./use-downloads-page";

type Model = ReturnType<typeof useDownloadsPage>;

export function DownloadPageHeader({ page }: { page: Model }) {
  const stats = page.stats;
  const panels = useContextPanels();
  const targets = pauseResumeTargets(page.torrents);
  const pending = Object.values(page.pendingActions);
  const summaryParts: { id: StatusFilter; label: string; hook: string }[] = [
    { id: "all" as const, label: `${stats.total} ${stats.total === 1 ? "download" : "downloads"}`, hook: "total" },
    ...(page.wantedTitleCount > 0
      ? [{ id: "all" as const, label: `${page.wantedTitleCount} searching`, hook: "searching" }]
      : []),
    ...(stats.downloading > 0 ? [{ id: "downloading" as const, label: `${stats.downloading} downloading`, hook: "downloading" }] : []),
    ...(stats.queued > 0 ? [{ id: "queued" as const, label: `${stats.queued} queued`, hook: "queued" }] : []),
    ...(stats.waiting > 0 ? [{ id: "waiting" as const, label: `${stats.waiting} waiting`, hook: "waiting" }] : []),
    ...(stats.done > 0 ? [{ id: "ready" as const, label: `${stats.done} ready`, hook: "ready" }] : []),
    ...(stats.paused > 0 ? [{ id: "paused" as const, label: `${stats.paused} paused`, hook: "paused" }] : []),
    ...(stats.error > 0
      ? [{ id: "attention" as const, label: needsAttentionLabel(stats.error), hook: "attention" }]
      : []),
  ];
  const liveSpeed = stats.downloading > 0 ? formatSpeed(stats.dlspeed) : null;

  return (
    <TfPageHeader
      title="Downloads"
      meta={
        <div className="flex flex-wrap items-center gap-x-3 text-[13px] tabular-nums text-muted-foreground lg:gap-x-1"
          data-downloads-summary>
          {summaryParts.map((part, index) => (
            <span key={part.hook} className="inline-flex items-center">
              {index > 0 ? <span aria-hidden className="hidden px-1 text-subtle-foreground lg:inline">·</span> : null}
              <Button type="button" variant="link" size="sm"
                className={cn("h-auto px-0 text-[13px] font-normal tabular-nums max-md:min-h-11 pointer-coarse:min-h-11",
                  part.id === "attention" ? "text-destructive" : "text-muted-foreground",
                  page.statusFilter === part.id && part.id !== "all" && "font-medium text-foreground underline")}
                aria-pressed={part.hook !== "searching" && page.statusFilter === part.id}
                onClick={() => page.setStatusFilter(part.id)}
                data-summary-part={part.hook}
                data-stat-value={part.hook === "downloading" ? stats.downloading : part.hook === "queued" ? stats.queued : undefined}>
                {part.label}
              </Button>
            </span>
          ))}
          {liveSpeed ? (
            <span className="inline-flex items-center font-mono text-info" data-summary-speed>
              {summaryParts.length > 0 ? <span aria-hidden className="hidden px-1 font-sans text-subtle-foreground lg:inline">·</span> : null}↓ {liveSpeed}
            </span>
          ) : null}
          {((page.maxActive.limits && page.maxActive.value != null) || !page.maxActive.settled) ? (
            <span className={cn("inline-flex items-center whitespace-nowrap", !page.maxActive.settled && "invisible")}
              aria-hidden={!page.maxActive.settled || undefined} inert={!page.maxActive.settled}
              data-max-active-inline={page.maxActive.limits?.source ?? "pending"}>
              {(summaryParts.length > 0 || Boolean(liveSpeed)) ? <span aria-hidden className="hidden px-1 text-subtle-foreground lg:inline">·</span> : null}
              {page.maxActive.limits?.source === "schedule" ? (
                <>up to {page.maxActive.limits.effective} at once (
                  <Button asChild variant="link" size="sm"
                    className="h-auto px-0 text-[13px] font-normal text-muted-foreground underline max-md:min-h-11 pointer-coarse:min-h-11">
                    <Link to="/settings?tab=folders" data-max-active-schedule>download hours</Link>
                  </Button>)
                </>
              ) : (
                <>up to <MaxActiveDownloadsControl variant="inline" value={page.maxActive.value ?? 1}
                  onChange={page.maxActive.change} className="mx-1.5" /> at once
                  <span role="status" aria-live="polite" className="ml-2 inline-block w-14 text-xs"
                    data-max-active-feedback>
                    {page.maxActive.status === "saving" ? "Saving…" : page.maxActive.status === "saved" ? "Saved" :
                      page.maxActive.status === "error" ? "Not saved" : "1–20"}
                  </span>
                </>
              )}
            </span>
          ) : null}
        </div>
      }
      actions={
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {page.torrents.length > 0 && (["pause", "resume"] as const).map((action) => {
            const Icon = action === "pause" ? Pause : Play;
            const busy = pending.includes(action);
            return <Button key={action} type="button" variant="ghost" size="sm"
              disabled={pending.length > 0 || targets[action].length === 0}
              aria-busy={busy || undefined}
              data-downloads-all={action}
              className="relative min-h-11"
              onClick={() => void page.actionMany(action, targets[action])}>
              <span className={cn("inline-flex items-center gap-2", busy && "opacity-0")}><Icon className="size-3.5" />{action === "pause" ? "Pause all" : "Resume all"}</span>
              {busy && <span className="absolute inset-0 grid place-items-center"><LoadingGlyph className="size-4" /></span>}
            </Button>;
          })}
          <Button type="button" variant="secondary" size="sm" onClick={() => void page.load()}
            aria-label="Refresh downloads" aria-busy={page.loading} data-downloads-refresh>
            <RefreshCw className={cn("h-3.5 w-3.5", page.loading && "animate-spin")} />Refresh
          </Button>
          <Button asChild variant="ghost" size="sm" className="min-h-11">
            <Link to="/settings?tab=folders" data-downloads-limits onClick={(event) => panels?.open("settings", event)}><SlidersHorizontal className="size-4" />Limits</Link>
          </Button>
        </div>
      }
    />
  );
}
