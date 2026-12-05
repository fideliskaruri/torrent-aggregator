import { useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/tf/confirm-dialog";
import {
  connectedLine,
  disconnect,
  saveOptions,
  scanLibrary,
  type JellyfinStatus,
} from "@/lib/jellyfin";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { JellyfinSignIn } from "./jellyfin-signin";

export function JellyfinConnected({ status, onChange }: { status: JellyfinStatus; onChange: (next: JellyfinStatus) => void }) {
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [reauth, setReauth] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [publicUrl, setPublicUrl] = useState(status.publicUrl ?? "");
  const ok = status.connection === "ok";

  async function savePublicUrl() {
    setSaving(true);
    try {
      onChange(await saveOptions({ publicUrl: publicUrl.trim() || null }));
      toast.success("Address saved.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save this change. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function triggerScan() {
    setScanning(true);
    try {
      toast.success(await scanLibrary());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not scan Jellyfin library. Try again.");
    } finally {
      setScanning(false);
    }
  }

  async function leave() {
    setLeaving(true);
    try {
      onChange(await disconnect());
      setConfirmOff(false);
      toast.success("Jellyfin disconnected.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not disconnect Jellyfin. Try again.");
    } finally {
      setLeaving(false);
    }
  }

  if (reauth) {
    return <JellyfinSignIn initialServer={status.serverUrl ?? ""} onCancel={() => setReauth(false)}
      onConnected={(next) => { setReauth(false); onChange(next); }} />;
  }

  const publicDirty = publicUrl.trim() !== (status.publicUrl ?? "");

  return (
    <div className="space-y-6" data-jellyfin-connected>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium text-foreground" data-jellyfin-status={status.connection}>
            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", ok ? "bg-success" : "bg-warning")} />
            {connectedLine(status)}
          </p>
          <p className="mt-0.5 break-all text-xs text-subtle-foreground">
            {status.serverName ? `${status.serverName} at ${status.serverUrl}` : status.serverUrl}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {ok ? (
            <Button type="button" variant="secondary" disabled={scanning} aria-busy={scanning}
              onClick={() => void triggerScan()} data-jellyfin-scan>
              <RefreshCw aria-hidden className={cn("size-4", scanning && "animate-spin")} />
              {scanning ? "Scanning…" : "Scan library now"}
            </Button>
          ) : null}
          <Button type="button" variant={ok ? "ghost" : "default"} onClick={() => setReauth(true)} data-jellyfin-reauth>
            {ok ? "Change account" : "Sign in again"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setConfirmOff(true)} data-jellyfin-disconnect>Disconnect</Button>
        </div>
      </div>

      {!ok ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          {status.message}
        </p>
      ) : null}

      <section className="space-y-2" data-jellyfin-public>
        <div>
          <h3 className="text-sm font-medium text-foreground">Address for your devices</h3>
          <p className="mt-0.5 text-xs text-subtle-foreground">
            Play in Jellyfin opens this address. Use the one your phone and TV reach.
          </p>
        </div>
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => {
          event.preventDefault();
          if (publicDirty) void savePublicUrl();
        }}>
          <Input aria-label="Address for your devices" type="url" inputMode="url" value={publicUrl} maxLength={2048}
            placeholder={status.serverUrl ?? ""} onChange={(event) => setPublicUrl(event.target.value)}
            className="min-w-0 flex-1" data-jellyfin-public-input />
          <Button type="submit" variant="secondary" disabled={!publicDirty || saving}
            aria-busy={saving}>{saving ? "Saving…" : "Save"}</Button>
        </form>
      </section>

      <ConfirmDialog open={confirmOff} onOpenChange={(next) => !leaving && setConfirmOff(next)} title="Disconnect Jellyfin?"
        description="TorrentFlow stops showing watch progress and Play in Jellyfin. Your Jellyfin libraries stay as they are."
        confirmLabel="Disconnect" busy={leaving} onConfirm={() => void leave()} />
    </div>
  );
}
