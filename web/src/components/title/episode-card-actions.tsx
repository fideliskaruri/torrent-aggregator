import { useEffect, useRef, useState, type ReactNode } from "react";
import { AudioLines,Check,Copy,FolderOpen,LoaderCircle,MoreHorizontal,RotateCw,Search,Settings,X } from "lucide-react";
import { useContextPanels } from "@/components/layout/context-panels";
import { useNavigate } from "react-router";
import { ownedAvailability } from "./owned-state";
import { PICK_RELEASE_LABEL } from "@/components/releases/release-picker-store";
import { FIND_ANOTHER_SOURCE_LABEL } from "@/components/releases/find-another-source";
import { completedSourceMediaFileId } from "@/components/releases/completed-source";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AvailabilityChip } from "@/components/browse/availability-chip";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/toast";
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { OwnedQuality } from "./owned-quality";
import { MediaPlayButton } from "@/components/tf/media-play-button";
import { DownloadGlyph } from "./episode-card-progress";
import type { WantedAction } from "@/components/wanted/wanted-actions";
import type { EpisodeRowModel } from "./merge-extras";
import type { TitleAction,TitleActionStatus } from "./title-actions";
import type { TitleDownloadPresentation } from "./title-download-state";
import { CARD_ACTION_PILL,CARD_ACTION_SLOT } from "./episode-card-layout";
import { useAudioCheckActions } from "./audio-check-notice";
import type { AudioCheck } from "@/lib/library/audio-check";

interface MoreMenuItem {
  label: string;
  icon: ReactNode;
  onSelect: () => void | Promise<unknown>;
  wait?: boolean;
  dataAttribute: string;
}

function MoreMenu({ label, identity, items }: { label: string; identity: string; items: MoreMenuItem[] }) {
  const [menu, setMenu] = useState({ identity, open: false });
  const [operations, setOperations] = useState<Record<string, { action: string; id: number }>>({});
  const running = useRef(new Set<string>());
  const operation = useRef(0);
  const menuSession = useRef(0);
  const liveIdentity = useRef(identity);
  liveIdentity.current = identity;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const pending = operations[identity]?.action ?? null;
  const open = menu.identity === identity && menu.open;
  if (items.length === 0) return null;
  return (
    <DropdownMenu open={open} onOpenChange={next => {
      menuSession.current += 1;
      setMenu({ identity, open: next });
    }}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon-lg"
          aria-label={`More actions for ${label}`}
          data-episode-more
          aria-busy={pending !== null || undefined}
          onClick={(event) => event.stopPropagation()}
          className={cn(CARD_ACTION_PILL, "w-11")}
        >
          {pending ? <LoaderCircle aria-hidden className="animate-spin" /> : <MoreHorizontal aria-hidden />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.dataAttribute}
            disabled={pending !== null}
            aria-busy={pending === item.dataAttribute || undefined}
            onSelect={(event) => {
              if (running.current.has(identity)) { event.preventDefault(); return; }
              if (!item.wait) { void item.onSelect(); return; }
              event.preventDefault();
              running.current.add(identity);
              const id = ++operation.current;
              const startedSession = menuSession.current;
              setOperations(current => ({ ...current, [identity]: { action: item.dataAttribute, id } }));
              void Promise.resolve().then(item.onSelect).catch((error: unknown) => {
                toast.error(error instanceof Error ? error.message : "Couldn't complete this action. Try again.");
              }).finally(() => {
                running.current.delete(identity);
                if (!mounted.current) return;
                setOperations(current => {
                  if (current[identity]?.id !== id) return current;
                  const next = { ...current }; delete next[identity]; return next;
                });
                // Closing/reopening or switching episodes transfers ownership of the menu.
                if (liveIdentity.current === identity && menuSession.current === startedSession)
                  setMenu({ identity, open: false });
              });
            }}
            {...{ [item.dataAttribute]: "" }}
          >
            {pending === item.dataAttribute ? <LoaderCircle aria-hidden className="animate-spin" /> : item.icon}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function EpisodeCardActions({
  jellyfinUrl,
  scopeIdentity,
  onDownloadTo,
  episode,
  canDownload,
  canOpen,
  opening,
  openEpisodeFile,
  offerFindSource,
  sourceHash,
  onFindAnother,
  wantedPending,
  onWantedAction,
  canPickRelease,
  onPickRelease,
  ownedText,
  downloadDisplayLabel,
  downloadAction,
  downloadStatus,
  downloadCanRun,
  transfer,
  onAction,
  available,
  requesterLabel,
  presentation,
  audio,
  onFilesChanged,
}: {
  jellyfinUrl?: string | null;
  scopeIdentity?: string;
  onDownloadTo?: (season: number, episode: number) => void;
  episode: EpisodeRowModel;
  canDownload: boolean;
  canOpen: boolean;
  opening: boolean;
  openEpisodeFile: () => void;
  offerFindSource: boolean;
  sourceHash: string | null;
  onFindAnother?: (hash: string, episodeLabel: string, season: number, episode: number, packed: boolean) => void;
  wantedPending: boolean;
  onWantedAction?: (season: number, episode: number, action: WantedAction) => void | Promise<void>;
  canPickRelease: boolean;
  onPickRelease?: (season: number, episode: number, replaceMediaFileId?: string) => void;
  ownedText: string | null;
  downloadDisplayLabel: string;
  downloadAction: TitleAction;
  downloadStatus: TitleActionStatus;
  downloadCanRun: boolean;
  transfer: EpisodeRowModel["transfer"];
  onAction: (action: TitleAction, label: string, resolution?: number) => void;
  available: boolean;
  requesterLabel: string | null;
  presentation: TitleDownloadPresentation;
  audio: AudioCheck;
  onFilesChanged?: () => void;
}) {
  const audioActions = useAudioCheckActions(audio, episode.label, onFilesChanged ?? (() => undefined), "toast");
  const panels = useContextPanels();
  const navigate = useNavigate();
  const availability = episode.owned ? ownedAvailability(episode.owned) : null;
  const menuItems: MoreMenuItem[] = [];
  if (canDownload && availability?.recovery && (canOpen || jellyfinUrl)) {
    menuItems.push({ label: "Storage settings", icon: <Settings />,
      onSelect: () => { if (panels) panels.open("settings"); else void navigate("/settings?tab=folders"); },
      dataAttribute: "data-episode-storage-settings" });
  }
  if (canDownload && onDownloadTo && downloadCanRun && !ownedText && !canOpen &&
      (presentation.state === "download" || presentation.state === "retry")) {
    menuItems.push({ label: "Download to…", icon: <FolderOpen />,
      onSelect: () => onDownloadTo(episode.season, episode.episode), dataAttribute: "data-episode-download-to" });
  }
  const replacementFileId = canDownload && onFilesChanged && onPickRelease
    ? completedSourceMediaFileId(episode.owned) : null;
  if (replacementFileId) {
    menuItems.push({ label: "Change source…", icon: <Search />,
      onSelect: () => onPickRelease?.(episode.season, episode.episode, replacementFileId),
      dataAttribute: "data-episode-change-source" });
  }
  if (onFilesChanged && audioActions.canFind && !replacementFileId) {
    menuItems.push({
      label: audio.kind === "failed" ? "Look for another copy again" : "Find another source",
      icon: <AudioLines />,
      onSelect: audioActions.findAnother,
      wait: true,
      dataAttribute: "data-episode-audio-find",
    });
  }
  if (onFilesChanged && audioActions.canChoose) {
    menuItems.push(
      { label: "Keep new copy", icon: <Check />, onSelect: audioActions.askKeepNew, dataAttribute: "data-episode-audio-keep-new" },
      { label: "Keep both copies", icon: <Copy />, onSelect: audioActions.keepBoth, wait: true, dataAttribute: "data-episode-audio-keep-both" },
    );
  }
  if (offerFindSource && sourceHash) {
    menuItems.push({
      label: FIND_ANOTHER_SOURCE_LABEL,
      icon: <Search />,
      onSelect: () => onFindAnother?.(sourceHash, episode.label, episode.season, episode.episode, episode.fromPack),
      dataAttribute: "data-episode-find-source",
    });
  }
  if (canDownload && wantedPending && onWantedAction) {
    menuItems.push(
      {
        label: "Try now",
        icon: <RotateCw />,
        onSelect: () => onWantedAction(episode.season, episode.episode, "try-now"),
        wait: true,
        dataAttribute: "data-episode-try-now",
      },
      {
        label: "Remove",
        icon: <X />,
        onSelect: () => onWantedAction(episode.season, episode.episode, "remove"),
        dataAttribute: "data-episode-remove",
      },
    );
  }
  const menuIdentity = `${scopeIdentity ?? episode.label}:${episode.season}:${episode.episode}:${episode.owned?.mediaFileId ?? "unowned"}`;
  const moreMenu = <MoreMenu label={episode.label} identity={menuIdentity} items={menuItems} />;

  return (
    <>
      {canOpen || jellyfinUrl ? (
        <span className={CARD_ACTION_SLOT}>
          {moreMenu}
          <MediaPlayButton
            name={episode.label}
            jellyfinUrl={jellyfinUrl}
            nativeAvailable={canOpen}
            nativeBusy={opening}
            variant="outline"
            size="icon-lg"
            data-episode-action
            data-action="play"
            onOpenNative={openEpisodeFile}
            className={cn(CARD_ACTION_PILL, "w-auto px-3 text-[13px]")}
          />
        </span>
      ) : ownedText && episode.owned ? (
        <span className={CARD_ACTION_SLOT}>
          {moreMenu}
          <OwnedQuality
            variant="row"
            owned={episode.owned}
            showRecovery={canDownload}
            pillClassName={CARD_ACTION_PILL}
          />
        </span>
      ) : canDownload && canPickRelease ? (
        <span className={CARD_ACTION_SLOT}>
          {moreMenu}
          <Button
            type="button"
            variant="outline"
            size="icon-lg"
            data-episode-action
            data-action="pick-release"
            aria-label={`${PICK_RELEASE_LABEL}, ${episode.label}`}
            title={downloadDisplayLabel}
            onClick={(event) => {
              event.stopPropagation();
              onPickRelease?.(episode.season, episode.episode);
            }}
            className={cn(CARD_ACTION_PILL, "w-auto px-3 text-[13px]")}
          >
            <Search aria-hidden />
            Pick a release
          </Button>
        </span>
      ) : canDownload ? (
        <span className={CARD_ACTION_SLOT}>
          {moreMenu}
          <Button
            type="button"
            variant="outline"
            size="icon-lg"
            data-episode-action
            data-action="download"
            data-action-kind={downloadAction.kind}
            aria-label={`${downloadDisplayLabel}, ${episode.label}`}
            aria-busy={downloadStatus === "pending" || undefined}
            disabled={!downloadCanRun}
            onClick={(event) => {
              event.stopPropagation();
              onAction(downloadAction, episode.label);
            }}
            className={cn(
              CARD_ACTION_PILL,
              transfer?.status === "downloading"
                ? "w-auto px-2.5 text-info"
                : "w-11",
            )}
          >
            <DownloadGlyph presentation={presentation} />
          </Button>
        </span>
      ) : available ? (
        <AvailabilityChip
          state="ready"
          data-episode-available
          className="absolute bottom-2 right-2 z-10 hidden sm:bottom-auto sm:top-2 sm:inline-flex"
        />
      ) : requesterLabel ? (
        <Badge
          data-episode-state={episode.state ?? undefined}
          className="absolute bottom-2 right-2 z-10 hidden bg-card/82 backdrop-blur-sm sm:bottom-auto sm:top-2 sm:inline-flex"
        >
          {requesterLabel}
        </Badge>
      ) : null}
      {audioActions.dialog}
    </>
  );
}
