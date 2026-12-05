import { LoadingGlyph } from "@/components/ui/loading";



const labels: Record<string, string> = {

  pause: "Pausing…", resume: "Resuming…", force: "Starting…",

  "retry-filing": "Trying again…", delete: "Removing…",

  "find-another-release": "Finding another source…",

};



/**

 * Click-to-feedback verification hooks (film and dialog share this indicator):

 * - Scope a row with [data-transfer-id], then assert aria-busy="true" and

 *   [data-download-action-pending="pause|resume|force|retry-filing"].

 * - Film/episode direct controls: data-torrent/episode-force-now, -resume,

 *   -retry-filing. Accessible labels: "Download {title} now", "Resume {title}",

 *   "Try {title} again". Overflow items keep "Pause", "Resume", "Download now".

 * - Page bulk: data-bulk-pause/resume; dialog bulk: data-dialog-bulk-pause/resume.

 *   Whole-series menus keep "Pause all" / "Resume all".

 * - Pending direct/bulk buttons expose aria-disabled; menu items are disabled.

 *   Command acknowledgement removes the indicator; quiet reconciliation runs independently.

 *   Error reconciliation retains the last rows unless a successful read removes them.

 */

export function DownloadActionPending({ action }: { action?: string }) {

  if (!action) return null;

  return <span role="status" data-download-action-pending={action}

    className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">

    <LoadingGlyph className="h-3.5 w-3.5" />{labels[action] ?? "Updating…"}

  </span>;

}
