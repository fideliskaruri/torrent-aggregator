import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Check, Download, Library, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonBody } from "@/components/title/button-body";
import { postAcquisition } from "@/components/title/title-action-request";
import { useDownloadSetup } from "@/components/setup/download-setup";
import { useCapabilities } from "@/lib/capabilities";
import { toast } from "@/lib/toast";
import { keepFocusNear } from "@/components/ui/focus-return";
import { browseReleaseGate } from "@/lib/browse/release-status";
import type { TitleResult } from "./group-titles";
import { SearchDownloadOptions, type SearchDownloadSelection, type SearchDownloadOutcome } from "./search-download-options";

/** Search uses the title command and the server's existing ownership/action projection. */
export function SearchTitleAction({ title }: { title: TitleResult }) {
  const { canDownload } = useCapabilities();
  const { ensureDownloadSetup } = useDownloadSetup();
  const [state, setState] = useState<"idle" | "pending" | "done">("idle");
  const [expanded, setExpanded] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  const trigger = useRef<HTMLButtonElement>(null);
  const completedLink = useRef<HTMLAnchorElement>(null);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const restoreAfterDownload = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (state === "done" && restoreAfterDownload.current) {
      completedLink.current?.focus({ preventScroll: true });
      restoreAfterDownload.current = false;
    }
  }, [state]);
  const action = title.action;
  if (!canDownload || !action || !title.href) return null;
  const classes = "relative size-11 shrink-0";
  if (action.kind === "local" || action.kind === "downloading" || state === "done") {
    const label = action.kind === "local" ? "In your library" : state === "done" ? "View download" : action.label;
    return <Button asChild variant="outline" size="icon" className={classes}>
      <Link ref={completedLink} to={action.kind === "local" ? action.href : "/downloads"} aria-label={`${label}: ${title.name}`} title={label}>
        {action.kind === "local" ? <Library aria-hidden /> : state === "done" ? <Check aria-hidden /> : <Download aria-hidden />}
      </Link>
    </Button>;
  }
  if (browseReleaseGate({ ...title, mediaType: title.isSeries ? "series" : "movie" }).gated || action.disabled) return null;
  async function download(selection: SearchDownloadSelection): Promise<SearchDownloadOutcome> {
    if (running.current) return {};
    running.current = true;
    setState("pending");
    try {
      if (!(await ensureDownloadSetup())) { if (mounted.current) setState("idle"); return {}; }
      const params = new URL(title.href!, window.location.origin).searchParams;
      const identity = {
        title: title.name, year: title.year, mediaType: params.get("type") ?? title.mediaType,
        provider: params.get("provider"), providerId: params.get("providerId"), format: title.format ?? null,
        preferredResolution: selection.preferredResolution,
      };
      if (selection.episodes !== null) {
        const failed: number[] = [];
        let message = "";
        // Existing episode command/pipeline, bounded fanout; never one request per title result.
        let cursor = 0;
        await Promise.all(Array.from({ length: Math.min(3, selection.episodes.length) }, async () => {
          while (cursor < selection.episodes!.length) {
            const episode = selection.episodes![cursor++];
            try {
              await postAcquisition(title.key, { ...identity, scope: "episode", season: selection.season, episode });
            } catch (error) {
              failed.push(episode);
              message = error instanceof Error ? error.message : "Couldn't queue these episodes.";
            }
          }
        }));
        if (failed.length) {
          if (mounted.current) setState("idle");
          return { error: `${selection.episodes.length - failed.length} queued. ${failed.length} couldn't be queued. ${message}`,
            failedEpisodes: failed.sort((a, b) => a - b) };
        }
      } else {
        await postAcquisition(title.key, { ...identity,
          scope: selection.season === null ? "title" : "season", season: selection.season });
      }
      if (mounted.current) {
        restoreAfterDownload.current = document.activeElement === trigger.current ||
          expandedRef.current && Boolean(document.activeElement?.closest("[data-search-download-options]"));
        setState("done"); setExpanded(false);
      }
      toast.success(selection.season !== null ? `Episodes queued for ${title.name}.` : `Looking for ${title.name}.`);
      return {};
    } catch (error) {
      if (mounted.current) setState("idle");
      return { error: error instanceof Error ? error.message : `Could not download ${title.name}. Try again.` };
    } finally { running.current = false; }
  }
  const label = action.kind === "get" ? action.label : "Download";
  return <><Button ref={trigger} type="button" variant="outline" size="icon" className={classes}
    aria-label={`${label} ${title.name}`} title={label} aria-expanded={expanded}
    aria-busy={state === "pending"} onClick={() => { if (!running.current) setExpanded((value) => !value); }} data-search-download>
    <ButtonBody pending={state === "pending"} icon={action.kind === "get" ? <Search aria-hidden /> : <Download aria-hidden />}><span className="sr-only">{label}</span></ButtonBody>
  </Button>
    {expanded && <SearchDownloadOptions title={title} pending={state === "pending"} onDownload={download}
      onCancel={() => {
        setExpanded(false);
        trigger.current?.focus();
        keepFocusNear(trigger.current);
      }} />}
  </>;
}
