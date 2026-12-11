import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";
import type { DownloadStatus } from "./types";

/** Updates arrive about once a second: glide linearly across that second instead of jumping in 200 ms then idling, and fade colour changes. */
export const PROGRESS_GLIDE = "transition-[transform,background-color] duration-1000 ease-linear motion-reduce:transition-none";

/** The fill colour of every transfer bar: done, failed, waiting or moving. */
export function transferBarTone(status: DownloadStatus, failing = false): string {
  return status === "ready"
    ? "bg-success"
    : status === "error" || failing
      ? "bg-destructive"
      : status === "paused" || status === "queued"
        ? "bg-subtle-foreground"
        : "bg-info";
}

/**
 * The one download progress bar: the bar, the floored percent and, while
 * something is moving, the speed. `mini` is the season tab's short bar.
 */
export function TransferProgress({
  percent,
  tone,
  label,
  speed = null,
  size = "md",
  showPercent = true,
  className,
  barClassName,
}: {
  percent: number;
  tone: string;
  label: string;
  speed?: string | null;
  size?: "md" | "sm" | "mini";
  showPercent?: boolean;
  className?: string;
  barClassName?: string;
}) {
  return (
    <div className={cn("flex items-center", size === "mini" ? "w-full gap-1.5" : "max-w-[480px] flex-wrap gap-x-2.5 gap-y-1", className)}>
      <Progress
        value={percent}
        aria-label={label}
        className={cn(
          size === "mini" ? "h-[3px] w-10 shrink-0 bg-white/[0.1]" : "h-[3px] min-w-24 flex-1 bg-white/[0.1]",
          barClassName,
        )}
        indicatorClassName={cn(tone, PROGRESS_GLIDE)}
      />
      {showPercent ? (
        <span className="shrink-0 text-[12px] tabular-nums text-subtle-foreground">{percent}%</span>
      ) : null}
      {speed ? (
        <span className="shrink-0 text-[12px] tabular-nums font-mono text-info">
          ↓ {speed}
        </span>
      ) : null}
    </div>
  );
}
