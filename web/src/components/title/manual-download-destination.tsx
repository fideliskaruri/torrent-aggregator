import { useCallback, useEffect, useId, useRef, useState } from "react";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonBody } from "./button-body";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NumberField } from "@/components/ui/number-field";
import { FolderPicker } from "@/components/settings/folder-picker";
import { listStorageRoots, type StorageRoot } from "@/lib/api/storage";
import { formatBytes } from "@/lib/format";
import { toast } from "@/lib/toast";
import { postAcquisition } from "./title-action-request";

const GB = 1024 ** 3;
const MAX_GB = Math.floor(Number.MAX_SAFE_INTEGER / GB);

export interface ManualDownloadContext {
  workKey: string;
  title: string;
  mediaType?: string | null;
  year?: number | null;
  provider?: string | null;
  providerId?: string | null;
  sourceType?: string | null;
  format?: string | null;
  preferredResolution?: number;
  onAccepted: () => void;
}
export interface ManualDownloadScope { season: number | null; episode: number | null }
interface Draft { session: number; context: ManualDownloadContext; scope: ManualDownloadScope }

function scopeKey(draft: Draft) {
  return `${draft.context.workKey}:${draft.scope.season ?? "film"}:${draft.scope.episode ?? "season"}`;
}
function scopeLabel(draft: Draft) {
  const { title } = draft.context;
  const { season, episode } = draft.scope;
  return season == null ? title : episode == null ? `${title} · Season ${season}` :
    `${title} · S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
}
function pathKey(path: string) {
  const normalized = path.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[a-z]:\//i.test(normalized) || normalized.startsWith("//") ? normalized.toLowerCase() : normalized;
}
function containingRoot(path: string, roots: StorageRoot[]) {
  const key = pathKey(path);
  if (!key) return null;
  return roots.filter(root => key === pathKey(root.path) || key.startsWith(pathKey(root.path) + "/"))
    .sort((a, b) => b.path.length - a.path.length)[0] ?? null;
}
function validPath(path: string) {
  const text = path.trim();
  if (!text || !(/^[a-z]:[\\/]/i.test(text) || text.startsWith("/") || text.startsWith("\\\\"))) return false;
  if (/^[a-z]:[\\/]*$/i.test(text) || /^[\\/]+$/.test(text)) return false;
  return !text.split(/[\\/]+/).some(segment => segment === "." || segment === "..");
}
function capBytes(value: string) {
  const text = value.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const gb = Number(text);
  const bytes = Math.round(gb * GB);
  return Number.isFinite(gb) && gb > 0 && gb <= MAX_GB && Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null;
}

/** One advanced acquisition draft. Default Download/setup never passes through here. */
export function useManualDownloadDestination(context?: ManualDownloadContext) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [, setOperationRevision] = useState(0);
  const nextSession = useRef(0);
  const current = useRef(context);
  current.current = context;
  const inFlight = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; nextSession.current += 1; }; }, []);
  const close = useCallback(() => { nextSession.current += 1; setDraft(null); }, []);
  const open = useCallback((scope: ManualDownloadScope) => {
    if (!current.current) return;
    setDraft({ session: ++nextSession.current, context: { ...current.current }, scope: { ...scope } });
  }, []);
  return {
    open,
    dialog: draft ? <ManualDownloadDestinationDialog key={draft.session} draft={draft}
      onClose={close} inFlight={inFlight.current} scopePending={inFlight.current.has(scopeKey(draft))}
      onOperationChange={() => { if (alive.current) setOperationRevision(value => value + 1); }}
      onAccepted={() => {
        if (!alive.current) return;
        if (current.current?.workKey === draft.context.workKey) draft.context.onAccepted();
        if (nextSession.current === draft.session) close();
      }} /> : null,
  };
}

function ManualDownloadDestinationDialog({ draft, onClose, onAccepted, inFlight, scopePending, onOperationChange }: {
  draft: Draft; onClose: () => void; onAccepted: () => void; inFlight: Set<string>;
  scopePending: boolean; onOperationChange: () => void;
}) {
  const id = useId();
  const [path, setPath] = useState("");
  const [cap, setCap] = useState("");
  const [roots, setRoots] = useState<StorageRoot[]>([]);
  const [rootsState, setRootsState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const live = useRef(true);
  const running = useRef(false);
  const browse = useRef<HTMLButtonElement>(null);
  const returningFromPicker = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    setRootsState("loading"); setLoadError(null);
    void listStorageRoots(controller.signal).then(rows => {
      if (controller.signal.aborted || !live.current) return;
      setRoots(rows); setRootsState("ready");
    }).catch((cause: unknown) => {
      if (controller.signal.aborted || !live.current) return;
      setRootsState("error"); setLoadError(cause instanceof Error ? cause.message : "Could not load storage locations.");
    });
    return () => controller.abort();
  }, [reload]);
  const root = rootsState === "ready" ? containingRoot(path, roots) : null;
  const rootUnavailable = root && (!root.enabled || !root.online || root.reviewRequired);
  const bytes = capBytes(cap);
  const pathValid = validPath(path);
  const valid = rootsState === "ready" && pathValid && !rootUnavailable && (root !== null || bytes !== null);
  const identity = scopeLabel(draft);
  const key = scopeKey(draft);
  const busy = pending || scopePending;
  async function submit() {
    if (!valid || running.current || inFlight.has(key)) return;
    running.current = true; inFlight.add(key); setPending(true); setError(null); onOperationChange();
    try {
      const { context, scope } = draft;
      const result = await postAcquisition(context.workKey, {
        scope: scope.season == null ? "title" : scope.episode == null ? "season" : "episode",
        season: scope.season, episode: scope.episode, title: context.title,
        mediaType: context.mediaType ?? null, year: context.year ?? null,
        ...(context.provider ? { provider: context.provider } : {}),
        ...(context.providerId ? { providerId: context.providerId } : {}),
        ...(context.sourceType ? { sourceType: context.sourceType } : {}),
        ...(context.format ? { format: context.format } : {}),
        ...(context.preferredResolution != null ? { preferredResolution: context.preferredResolution } : {}),
        destinationDirectory: path.trim(), ...(root ? {} : { newLocationMaxBytes: bytes }),
      });
      toast.success(result.message || `Looking for ${identity}.`);
      onAccepted();
    } catch (cause: unknown) {
      if (live.current) setError(cause instanceof Error ? cause.message : "Could not start this download. Try again.");
    } finally {
      running.current = false; inFlight.delete(key); onOperationChange();
      if (live.current) setPending(false);
    }
  }
  function returnFromPicker() { returningFromPicker.current = true; setPickerOpen(false); }
  return <>
    <Dialog open={!pickerOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-4 overflow-y-auto sm:max-w-xl"
        data-manual-download-dialog onOpenAutoFocus={event => {
          if (returningFromPicker.current) { event.preventDefault(); browse.current?.focus(); returningFromPicker.current = false; }
        }} onCloseAutoFocus={event => { if (pickerOpen) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>Download to…</DialogTitle>
          <DialogDescription className="break-words pr-6" data-manual-download-identity>{identity}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className="space-y-2">
            <label htmlFor={`${id}-path`} className="text-sm font-medium">Folder on the TorrentFlow computer</label>
            <div className="flex gap-2">
              <Input id={`${id}-path`} value={path} autoComplete="off" placeholder="E:\Media\My folder"
                className="h-11 min-w-0" disabled={busy} aria-describedby={`${id}-hint`}
                onChange={event => { setPath(event.target.value); setError(null); }} />
              <Button ref={browse} type="button" variant="outline" className="h-11 shrink-0" disabled={busy}
                onClick={() => setPickerOpen(true)}><FolderOpen aria-hidden />Browse</Button>
            </div>
          </div>
          {rootsState === "loading" ? <p role="status" className="text-xs text-subtle-foreground">Loading storage locations…</p> :
            rootsState === "error" ? <div role="alert" className="flex items-center gap-3 text-sm">
              <span className="text-destructive">{loadError}</span>
              <Button type="button" variant="outline" className="h-11 shrink-0" onClick={() => setReload(value => value + 1)}>Try again</Button>
            </div> : root ? <div id={`${id}-hint`} className="space-y-1 text-xs text-subtle-foreground" data-manual-existing-root>
              <p className="break-all">Uses {root.path}</p>
              <p>{root.maxAllocatedBytes == null ? "No configured allocation limit" : `${formatBytes(root.maxAllocatedBytes)} allocation limit`}
                {root.freeBytes != null ? ` · ${formatBytes(root.freeBytes)} free on drive` : " · Drive space unavailable"}</p>
              {rootUnavailable ? <p className="text-warning">{!root.enabled ? "This location is disabled." : root.reviewRequired ? "Check this location in Settings first." : "Reconnect this drive before downloading."}</p> : null}
            </div> : <div className="space-y-2" id={`${id}-hint`}>
              <label htmlFor={`${id}-cap`} className="block text-sm font-medium">Space limit for this folder</label>
              <NumberField id={`${id}-cap`} label="Space limit for this folder" value={cap}
                onValueChange={next => { setCap(next); setError(null); }} min={0.01} max={MAX_GB}
                step={0.5} unit="GB" disabled={busy} invalid={cap !== "" && bytes === null} />
              <p className="text-xs text-subtle-foreground">Drive space is checked before downloading.</p>
            </div>}
          <div className="min-h-8 text-xs leading-4" aria-live="polite" data-manual-download-message>
            {error ? <p role="alert" className="text-destructive">{error}</p> :
              path && !pathValid ? <p className="text-destructive">Enter an absolute folder path, not a drive root or parent path.</p> :
              rootsState === "ready" && !root && cap && bytes === null ? <p className="text-destructive">Enter a positive space limit up to {MAX_GB.toLocaleString()} GB.</p> : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>{busy ? "Close" : "Cancel"}</Button>
            <Button type="submit" className="relative min-h-11 min-w-32" disabled={!valid}
              aria-disabled={busy || inFlight.has(key) || undefined}
              aria-busy={busy || undefined} data-manual-download-submit>
              <ButtonBody pending={busy} icon={null}>Download</ButtonBody>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <FolderPicker open={pickerOpen} initialPath={path} onClose={returnFromPicker} onSelect={selected => {
      setPath(selected); setError(null); returnFromPicker();
    }} />
  </>;
}
