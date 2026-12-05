import { useEffect, useRef, useState, type ComponentProps, type MouseEvent } from "react";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonBody } from "@/components/title/button-body";
import { send } from "@/lib/api";
import { cn } from "@/lib/utils";

type Props = Omit<ComponentProps<typeof Button>, "asChild" | "children" | "onClick" | "aria-label"> & {
  name: string;
  jellyfinUrl?: string | null;
  nativeAvailable: boolean;
  nativeBusy?: boolean;
  onOpenNative: () => void | Promise<void>;
  onCheckingChange?: (busy: boolean) => void;
  label?: string;
};

/** One playback policy for titles and episodes; no idle polling or media reads. */
export function MediaPlayButton({ name, jellyfinUrl, nativeAvailable, nativeBusy = false,
  onOpenNative, onCheckingChange, label = "Play", disabled, className, ...props }: Props) {
  const [checking, setChecking] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  const request = useRef<AbortController | null>(null);
  const reservedTab = useRef<Window | null>(null);
  const checkingChanged = useRef(onCheckingChange);
  useEffect(() => { checkingChanged.current = onCheckingChange; }, [onCheckingChange]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current?.abort();
      reservedTab.current?.close();
      checkingChanged.current?.(false);
    };
  }, []);
  const busy = checking || nativeBusy;

  async function play(event: MouseEvent<HTMLElement>) {
    event.stopPropagation();
    if (disabled || busy || pending.current) { event.preventDefault(); return; }
    // A remote client retains the normal Jellyfin link; it cannot launch the host's player.
    if (jellyfinUrl && !nativeAvailable) return;
    event.preventDefault();
    if (!nativeAvailable) return;
    pending.current = true;
    setChecking(true);
    onCheckingChange?.(true);
    try {
      if (jellyfinUrl) {
        let player: Window | null = null;
        try {
          player = window.open("about:blank", "_blank");
          if (player) {
            player.opener = null;
            player.document.title = "Checking Jellyfin…";
            player.document.body.textContent = "Checking Jellyfin. If it is unavailable, TorrentFlow will open your computer’s player.";
            reservedTab.current = player;
          }
        } catch { player?.close(); player = null; }
        if (player) {
          const controller = new AbortController(); request.current = controller;
          const timeout = window.setTimeout(() => controller.abort(), 2500);
          let available = false;
          try {
            const result = await send<{ ok: boolean }>("/api/settings/jellyfin/test", {
              method: "POST", body: {}, signal: controller.signal,
            });
            available = result.ok && result.data?.ok === true;
          } catch { /* A failed connection uses the local copy. */ }
          finally { window.clearTimeout(timeout); request.current = null; }
          if (!alive.current || player.closed) return;
          if (available) { player.location.replace(jellyfinUrl); reservedTab.current = null; return; }
          player.close(); reservedTab.current = null;
        }
      }
      if (alive.current) await onOpenNative();
    } finally {
      pending.current = false;
      if (alive.current) { setChecking(false); onCheckingChange?.(false); }
    }
  }

  if (!jellyfinUrl && !nativeAvailable) return null;
  const accessible = jellyfinUrl ? `Play ${name} in Jellyfin (opens in a new tab)` : `Play ${name} in your computer's default player`;
  const body = <ButtonBody pending={busy} icon={<Play aria-hidden />}>{label}</ButtonBody>;
  return jellyfinUrl ? <Button {...props} asChild disabled={disabled || busy} className={cn("relative", className)}>
    <a href={jellyfinUrl} target="_blank" rel="noopener noreferrer" onClick={(event) => void play(event)}
      aria-label={accessible} aria-busy={busy || undefined} aria-disabled={disabled || busy || undefined}>{body}</a>
  </Button> : <Button {...props} type="button" disabled={disabled || busy} className={cn("relative", className)}
    aria-label={accessible} aria-busy={busy || undefined} onClick={(event) => void play(event)}>{body}</Button>;
}
