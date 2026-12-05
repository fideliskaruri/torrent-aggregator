import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RefreshCw, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  connectionState,
  probeNow,
  subscribeConnection,
} from "@/lib/connection-watch";
import { isSessionExpired, subscribeSessionExpired } from "@/lib/session-expiry";
import { getRememberedDesktopLaunchUri } from "@/lib/desktop";

/** Shows generic server connection status, unless the session-expired prompt is active. */
export function ConnectionBanner() {
  const state = useSyncExternalStore(subscribeConnection, connectionState, () => "online" as const);
  const expired = useSyncExternalStore(subscribeSessionExpired, isSessionExpired, () => false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");
  const launchDeadline = useRef<number | null>(null);
  useEffect(() => {
    if (!starting) return;
    if (state === "online") { setStarting(false); setStartError(""); return; }
    const tick = window.setInterval(() => {
      if (Date.now() >= (launchDeadline.current ?? 0)) {
        setStarting(false);
        setStartError("TorrentFlow has not answered. Allow your browser to open TorrentFlow, or open it from the Start menu, then check the connection.");
      } else void probeNow();
    }, 1500);
    return () => window.clearInterval(tick);
  }, [starting, state]);
  if (state === "online" || expired) return null;

  const offline = state === "offline";
  const launchUri = getRememberedDesktopLaunchUri();
  function start() {
    if (!launchUri || starting) return;
    setStarting(true);
    setStartError("");
    launchDeadline.current = Date.now() + 30_000;
    try { window.location.assign(launchUri); }
    catch { setStarting(false); setStartError("Your browser could not open TorrentFlow. Open it from the Start menu, then check the connection."); }
  }
  return (
    <div
      role="status"
      aria-live="polite"
      data-connection-banner={state}
      className="border-b border-[var(--accent-border)] bg-card"
    >
      <div className="container-app flex flex-col gap-2 py-2 lg:flex-row lg:items-center">
        <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-foreground">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-brand-foreground" aria-hidden="true" />
          <span>
            {offline ? "You're offline." : "TorrentFlow is disconnected."}{" "}
            <span className="text-muted-foreground">
              Reconnecting automatically.
            </span>
            {starting ? <span className="block text-muted-foreground">Allow your browser to open TorrentFlow. Waiting for the server…</span> : null}
            {startError ? <span className="block text-muted-foreground">{startError}</span> : null}
          </span>
        </p>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
        {launchUri ? <Button type="button" variant="secondary" className="min-h-11 shrink-0"
          onClick={start} disabled={starting} aria-busy={starting} data-connection-start>
          {starting ? "Starting TorrentFlow…" : "Start TorrentFlow"}
        </Button> : null}
        <Button
          type="button"
          variant="secondary"
          onClick={() => void probeNow()}
          className="min-h-11 shrink-0"
          data-connection-retry
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Check connection
        </Button>
        </div>
      </div>
    </div>
  );
}
