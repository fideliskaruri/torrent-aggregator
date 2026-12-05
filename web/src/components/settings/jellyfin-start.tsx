import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { localJellyfinStart, type LocalJellyfinStartStatus } from "@/lib/desktop";
import { checkConnection, type JellyfinStatus } from "@/lib/jellyfin";

export function JellyfinStart({ onChange }: { onChange: (status: JellyfinStatus) => void }) {
  const [capability, setCapability] = useState<LocalJellyfinStartStatus | null>(null);
  const [pendingAction, setPendingAction] = useState<"start" | "check" | null>(null);
  const busy = pendingAction !== null;
  const inFlight = useRef(false);
  const [message, setMessage] = useState("");
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void localJellyfinStart(false, controller.signal).then((next) => { if (!controller.signal.aborted) setCapability(next); })
      .catch(() => { /* Remote owners cannot control local services. */ });
    return () => { controller.abort(); };
  }, []);

  async function start(requestStart: boolean) {
    const controller = lifetime.current;
    if (inFlight.current || !controller || controller.signal.aborted) return;
    inFlight.current = true;
    setPendingAction(requestStart ? "start" : "check");
    setMessage(requestStart ? "Asking Windows to start Jellyfin…" : "Checking the Jellyfin connection…");
    try {
      const result = requestStart ? await localJellyfinStart(true, controller.signal) : capability;
      if (controller.signal.aborted) return;
      if (requestStart && result) {
        setCapability(result);
        setMessage(result.message);
        if (!result.available) return;
      }
      // A service acknowledgement is not a successful connection. Verify the saved account afresh.
      // Check is one request; only service startup waits for bounded readiness retries.
      const deadline = Date.now() + 45_000;
      do {
        const status = await checkConnection(requestStart
          ? AbortSignal.any([controller.signal, AbortSignal.timeout(Math.max(1, deadline - Date.now()))])
          : controller.signal);
        if (controller.signal.aborted) return;
        onChange(status);
        setMessage(status.message);
        if (!requestStart || status.connection === "ok" || status.connection === "unauthorized") {
          return;
        }
        await new Promise<void>((resolve) => {
          const finish = () => { window.clearTimeout(timer); controller.signal.removeEventListener("abort", finish); resolve(); };
          const timer = window.setTimeout(finish, 1500);
          controller.signal.addEventListener("abort", finish, { once: true });
          if (controller.signal.aborted) finish();
        });
      } while (!controller.signal.aborted && Date.now() < deadline);
      if (!controller.signal.aborted) setMessage("Jellyfin has not answered yet. Open Jellyfin on this computer and check its service log, then check the connection again.");
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : requestStart
        ? "Could not start Jellyfin. Open it on this computer and try again."
        : "Could not check the Jellyfin connection. Try again.");
    } finally {
      inFlight.current = false;
      if (!controller.signal.aborted) setPendingAction(null);
    }
  }

  if (!capability) return null;
  return <div className="space-y-2" data-jellyfin-local-start>
    <div className="flex flex-wrap gap-2">
    {capability.available && capability.state !== "running" ? <Button type="button" variant="secondary" className="min-h-11 min-w-44"
      disabled={busy} aria-busy={pendingAction === "start"} onClick={() => void start(true)} data-jellyfin-start>
      {pendingAction === "start" ? "Starting Jellyfin…" : "Start Jellyfin"}
    </Button> : null}
    <Button type="button" variant="secondary" className="min-h-11 min-w-44" disabled={busy} aria-busy={pendingAction === "check"}
      onClick={() => void start(false)} data-jellyfin-check>{pendingAction === "check" ? "Checking connection…" : "Check connection"}</Button>
    </div>
    <p role="status" className="text-sm text-muted-foreground">{message || capability.message}</p>
  </div>;
}
