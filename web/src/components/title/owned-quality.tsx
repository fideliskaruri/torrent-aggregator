import { HardDrive, Unplug, TriangleAlert, FileWarning, Settings } from "lucide-react";
import type { MouseEvent } from "react";
import { Link } from "react-router";
import { useContextPanels } from "@/components/layout/context-panels";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { qualityLabel } from "@/lib/torrents/quality";
import { cn } from "@/lib/utils";
import { ownedAvailability, ownedLabel } from "./owned-state";
import type { TitleOwned } from "./types";

export interface OwnedQualityProps {
  owned: TitleOwned;
  variant: "title" | "row";
  pillClassName?: string;
  className?: string;
  showRecovery?: boolean;
}

export function OwnedQuality({ owned, variant, pillClassName, className, showRecovery = false }: OwnedQualityProps) {
  const panels = useContextPanels();
  const ownedText = ownedLabel(owned) ?? "In your library";
  const quality = qualityLabel(owned.resolution);
  const state = ownedAvailability(owned);
  const Icon = state.state === "available" ? HardDrive : state.state === "drive_offline" ? Unplug :
    state.state === "missing" ? FileWarning : TriangleAlert;
  const tone = state.tone === "success" ? "text-success" :
    state.tone === "danger" ? "text-destructive" : "text-warning";
  const recovery = showRecovery && state.recovery;
  const recoveryLabel = `${state.label}. ${state.recovery} Open storage settings`;
  const openSettings = (event: MouseEvent<HTMLAnchorElement>) => {
    event.stopPropagation();
    panels?.open("settings", event);
  };

  if (variant === "row") {
    return (
      <span className={cn("flex min-w-0 items-center gap-1.5", className)} data-owned-quality={state.state}>
        {recovery ? <Button asChild variant="outline"
          className={cn(pillClassName, "min-h-11 min-w-0 px-3 text-[13px] font-medium", tone)}>
          <Link to="/settings?tab=folders" onClick={openSettings} data-owned-recovery data-episode-owned
            aria-label={recoveryLabel} title={recoveryLabel}>
            <Icon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{state.label}</span>
            <Settings aria-hidden className="size-3.5 shrink-0" />
          </Link>
        </Button> :
        <Badge
          data-episode-owned
          aria-label={ownedText}
          title={ownedText}
          className={cn(pillClassName, "border px-3 text-[13px] font-medium", tone)}
        >
          <Icon aria-hidden className="size-3.5 shrink-0" />
          {state.label}{quality && state.state === "available" ? ` · ${quality}` : ""}
        </Badge>
        }
      </span>
    );
  }

  return (
    <div data-title-owned data-owned-quality={state.state}
      className={cn("flex w-full min-w-0 flex-col gap-2 md:mr-2 md:w-auto md:flex-row md:flex-wrap md:items-center", className)}>
      <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Icon aria-hidden className={cn("size-4 shrink-0", tone)} />
        <span data-owned-text className={tone}>{state.label}</span>
        {quality ? <><span aria-hidden>·</span><span>{quality}</span></> : null}
      </p>
      {recovery ? <div className="flex min-w-0 flex-wrap items-center gap-x-3">
        <p className="max-w-prose text-xs text-muted-foreground">{state.recovery}</p>
        <Button asChild variant="link" className="min-h-11 px-0">
          <Link to="/settings?tab=folders" onClick={openSettings} data-owned-recovery aria-label={recoveryLabel}>
            <Settings aria-hidden />Storage settings
          </Link>
        </Button>
      </div> : null}
    </div>
  );
}
