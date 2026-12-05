import { readJsonBody } from "@/lib/api-json";
import { get, send } from "@/lib/api";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useContextPanels } from "@/components/layout/context-panels";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { LoadingGlyph } from "@/components/ui/loading";
import { formatBytes } from "@/lib/format";

interface RecoveryInfo {
  dataDirectory: string;
  downloadDirectory?: string | null;
  hasMedia: boolean;
}

interface SourceCandidate {
  id: string;
  source: string;
  hash: string;
  name: string;
  sizeBytes: number;
  savePath: string;
  dataExists: boolean;
  complete: boolean;
  alreadyImported: boolean;
}

interface SourceScan {
  candidates: SourceCandidate[];
  warnings: string[];
}

type RecoveryResult = { info: RecoveryInfo | null; error: boolean };
let prefetched: { promise: Promise<RecoveryResult>; result: RecoveryResult | null } | null = null;

async function fetchRecovery(signal?: AbortSignal): Promise<RecoveryResult> {
  try {
    const response = await get("/api/settings/download-recovery", { signal, cache: "no-store" });
    if (response.status === 404 || response.status === 403) return { info: null, error: false }; // Owner-only, hidden on remote access.
    if (!response.ok) throw new Error("Could not inspect download storage");
    return { info: await readJsonBody<RecoveryInfo>(response), error: false };
  } catch {
    return { info: null, error: !signal?.aborted };
  }
}

/**
 * Starts the recovery lookup so a page can hold its skeleton until this block
 * is known too. Without it the block arrives after the page and pushes every
 * field below it down.
 */
export function prefetchDownloadRecovery(): Promise<RecoveryResult> {
  const entry: NonNullable<typeof prefetched> = {
    promise: fetchRecovery().then((result) => {
      entry.result = result;
      return result;
    }),
    result: null,
  };
  prefetched = entry;
  return entry.promise;
}

function takePrefetched(): RecoveryResult | null {
  const result = prefetched?.result ?? null;
  if (result) prefetched = null;
  return result;
}

export function DownloadRecovery({ mode = "all", onImported, revision }: {
  mode?: "empty" | "all";
  onImported?: () => void;
  revision?: string;
}) {
  const [initial] = useState(takePrefetched);
  const [info, setInfo] = useState<RecoveryInfo | null>(initial?.info ?? null);
  const [settled, setSettled] = useState(initial != null);
  const navigate = useNavigate();
  const panels = useContextPanels();
  function openImport(path?: string) {
    if (panels?.panel === "settings") panels.openImport(path);
    else void navigate(`/settings/library${path ? `?path=${encodeURIComponent(path)}` : ""}`);
  }
  const [error, setError] = useState(initial?.error ?? false);
  const [skipFirstFetch] = useState(() => ({ current: initial != null }));
  const [retry, setRetry] = useState(0);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [sourceState, setSourceState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [sourceScan, setSourceScan] = useState<SourceScan | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [acknowledged, setAcknowledged] = useState(false);
  const [sourceBusy, setSourceBusy] = useState(false);
  useEffect(() => {
    if (skipFirstFetch.current) {
      skipFirstFetch.current = false;
      return;
    }
    const abort = new AbortController();
    setError(false);
    setSettled(false);
    void fetchRecovery(abort.signal).then((result) => {
      if (abort.signal.aborted) return;
      setInfo(result.info);
      setError(result.error);
      setSettled(true);
    });
    return () => abort.abort();
  }, [retry, revision, skipFirstFetch]);

  async function scanSources() {
    setSourceState("loading");
    try {
      const response = await get("/api/settings/download-recovery/sources", { cache: "no-store" });
      if (response.status === 404 || response.status === 403) {
        setInfo(null);
        setSourceScan(null);
        setSelectedIds(new Set());
        setSourceOpen(false);
        setSourceState("ready");
        return;
      }
      if (!response.ok) throw new Error("Could not scan other torrent clients");
      const result = ((await readJsonBody(response)) ?? {}) as SourceScan;
      setSourceScan(result);
      setSelectedIds(new Set(result.candidates.filter((candidate) => !candidate.alreadyImported).map((candidate) => candidate.id)));
      setAcknowledged(false);
      setSourceState("ready");
    } catch {
      setSourceState("error");
      toast.error("Could not scan other torrent clients. Try again.");
    }
  }

  function openSourceImport() {
    setSourceOpen(true);
    void scanSources();
  }

  async function importSources() {
    if (!acknowledged || selectedIds.size === 0 || sourceBusy) return;
    setSourceBusy(true);
    const pending = toast.loading("Importing selected torrents…");
    try {
      const response = await send("/api/settings/download-recovery/sources", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [...selectedIds], acknowledged: true }),
      });
      const result = ((await readJsonBody(response)) ?? {}) as {
        imported?: number;
        paused?: number;
        skipped?: number;
        failed?: number;
        errors?: string[];
        error?: string;
      };
      if (!response.ok) throw new Error(result.error || result.errors?.[0] || "Could not import selected torrents");
      toast.dismiss(pending);
      const summary = `Imported ${result.imported ?? 0}; paused ${result.paused ?? 0}; skipped ${result.skipped ?? 0}.`;
      if ((result.failed ?? 0) > 0 || (result.errors?.length ?? 0) > 0) {
        const errors = result.errors ?? [];
        const waiting = errors.filter((e) => e.includes("confirm the matching title")).length;
        const failed = Math.max((result.failed ?? errors.length) - waiting, 0);
        const parts = [
          waiting > 0 ? `${waiting} ${waiting === 1 ? "is" : "are"} waiting for you to pick a title.` : "",
          failed > 0 ? `${failed} could not be imported.` : "",
        ].filter(Boolean).join(" ");
        if (waiting > 0) setSourceOpen(false);
        toast.warning(`${summary} ${parts}`, {
          description: failed > 0 ? errors.find((e) => !e.includes("confirm the matching title")) : undefined,
          action: waiting > 0 ? { label: "Review in Import", onClick: () => openImport() } : undefined,
          duration: waiting > 0 ? 20000 : undefined,
        });
      } else {
        toast.success(`${summary} Other client data was left unchanged.`);
      }
      onImported?.();
      await scanSources();
    } catch (cause) {
      toast.dismiss(pending);
      toast.error(cause instanceof Error ? cause.message : "Could not import selected torrents");
    } finally {
      setSourceBusy(false);
    }
  }

  function importFiles() {
    if (info?.downloadDirectory) openImport(info.downloadDirectory);
  }

  const groupedSources = useMemo(() => {
    const groups = new Map<string, SourceCandidate[]>();
    for (const candidate of sourceScan?.candidates ?? []) {
      const group = groups.get(candidate.source) ?? [];
      group.push(candidate);
      groups.set(candidate.source, group);
    }
    return [...groups.entries()];
  }, [sourceScan]);

  if (error) return <div role="status" className="text-xs text-muted-foreground">
    Storage details unavailable.{" "}
    <Button type="button" variant="ghost" size="sm" onClick={() => setRetry((value) => value + 1)}>Retry storage details</Button>
  </div>;
  if (!info && settled) return null;
  if (!info) return <div aria-hidden className="min-w-0 space-y-3 text-xs" data-download-recovery-pending>
    {mode !== "empty" && <div className="min-w-0 space-y-0.5 text-muted-foreground">
      <p className="text-subtle-foreground">App data folder</p>
      <div className="flex h-[1.625em] items-center"><div className="h-3 w-48 max-w-full animate-pulse rounded bg-muted" /></div>
    </div>}
    <div className="space-y-2">
      <p className="text-muted-foreground">
        {mode === "empty" ? "Recover downloads already held by another torrent client, or scan your local folder for media."
          : "Scan the saved download folder for films and episodes you already have and add them to your library."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled tabIndex={-1}>Import existing downloads</Button>
        <Button type="button" variant="secondary" disabled tabIndex={-1}>Import from another client</Button>
      </div>
    </div>
  </div>;
  return <div className="min-w-0 space-y-3 text-xs" data-download-recovery>
    {mode !== "empty" && <dl className="min-w-0 space-y-2 text-muted-foreground" data-storage-paths>
      <div className="min-w-0 space-y-0.5">
        <dt className="text-subtle-foreground">App data folder</dt>
        <dd className="w-full break-all font-mono leading-relaxed">{info.dataDirectory}</dd>
      </div>
      {!info.downloadDirectory ? <div className="min-w-0 space-y-0.5">
        <dt className="text-subtle-foreground">Download folder</dt>
        <dd className="w-full break-all font-mono leading-relaxed">{info.downloadDirectory || "Not configured. Choose and save a folder below."}</dd>
      </div> : null}
    </dl>}
    <div className="space-y-2">
      <p className="text-muted-foreground">
        {mode === "empty" && info.hasMedia ? "Media files already exist in your download folder. Recover them without downloading again."
          : mode === "empty" ? "Recover downloads already held by another torrent client, or scan your local folder for media."
          : "Scan the saved download folder for films and episodes you already have and add them to your library."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={!info.downloadDirectory}
          aria-label="Import existing downloads" data-import-downloads onClick={importFiles}>
          Import existing downloads
        </Button>
        <Button type="button" variant="secondary" aria-label="Import from another torrent client"
          data-import-other-client onClick={openSourceImport}>
          Import from another client
        </Button>
      </div>
    </div>
    <Dialog open={sourceOpen} onOpenChange={setSourceOpen}>
      <DialogContent className="flex max-h-[95dvh] flex-col gap-4 overflow-hidden p-5 sm:max-w-2xl" data-source-import-panel>
        <DialogHeader className="pr-10">
          <DialogTitle>Import from another torrent client</DialogTitle>
          <DialogDescription>
            Select downloads to add here. Torrent data is never copied or moved, and the other client is never edited.
          </DialogDescription>
        </DialogHeader>
        <div className="shrink-0 rounded-md border border-border bg-muted p-3 text-muted-foreground">
          <p><strong className="text-foreground">Before importing:</strong> close the other client or remove these torrents from it without deleting their data.</p>
          <Label className="mt-3 min-h-11 text-xs font-normal leading-normal text-foreground">
            <Checkbox checked={acknowledged} disabled={sourceBusy} onCheckedChange={(checked) => setAcknowledged(checked === true)}
              aria-label="Acknowledge other client is closed or torrents were removed without deleting data" data-source-acknowledgment />
            I understand the other client must be closed or have these torrents removed without deleting data.
          </Label>
        </div>
        {sourceState === "loading" && <div role="status" className="flex items-center gap-2 text-muted-foreground"><LoadingGlyph className="h-4 w-4" /> Scanning configured torrent clients…</div>}
        {sourceState === "error" && <div role="alert" className="space-y-2 text-muted-foreground"><p>Source scan failed.</p><Button type="button" variant="ghost" onClick={() => void scanSources()} data-source-scan-retry>Retry scan</Button></div>}
        {sourceState === "ready" && (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1" data-source-candidates>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" disabled={sourceBusy} onClick={() => setSelectedIds(new Set(sourceScan?.candidates.filter(c => !c.alreadyImported).map(c => c.id)))}>Select all</Button>
              <Button type="button" variant="ghost" disabled={sourceBusy} onClick={() => setSelectedIds(new Set())}>Clear selection</Button>
              <Button type="button" variant="ghost" disabled={sourceBusy} onClick={() => void scanSources()}>Scan again</Button>
            </div>
            {sourceScan?.warnings.map((warning, index) => <p key={index} className="break-words rounded-md border border-brand/40 bg-muted p-3 text-muted-foreground" data-source-warning>{warning}</p>)}
            {groupedSources.length === 0 && <p className="rounded-md border border-dashed border-border p-4 text-muted-foreground">No other-client downloads were found. You can retry the scan or use the local-folder import.</p>}
            {groupedSources.map(([source, candidates]) => (
              <section key={source} className="space-y-2" data-source-group={source}>
                <h3 className="font-medium text-foreground">{source}</h3>
                {candidates.map((candidate) => (
                  <Label key={candidate.id} className="items-start gap-3 rounded-md border border-border bg-card p-3 text-xs font-normal leading-normal" data-source-candidate={candidate.id}>
                    <Checkbox checked={selectedIds.has(candidate.id)} disabled={sourceBusy || candidate.alreadyImported}
                      onCheckedChange={(checked) => setSelectedIds((current) => {
                        const next = new Set(current);
                        if (checked === true) next.add(candidate.id); else next.delete(candidate.id);
                        return next;
                      })} aria-label={`Select ${candidate.name}`} />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="block break-words font-medium text-foreground">{candidate.name}</span>
                      <span className="block text-muted-foreground">{formatBytes(candidate.sizeBytes) ?? "Unknown size"} · {candidate.complete ? "Complete (advisory)" : "Partial"} · {candidate.dataExists ? "Data found" : "Data missing"}</span>
                      <span className="block break-all font-mono text-subtle-foreground">{candidate.savePath}</span>
                      <span className="block text-subtle-foreground">{candidate.dataExists ? "Hash will be rechecked" : "Will import paused until you restore the files or resume"}{candidate.alreadyImported ? " · Already imported" : ""}</span>
                    </span>
                  </Label>
                ))}
              </section>
            ))}
          </div>
        )}
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="ghost" onClick={() => setSourceOpen(false)} data-source-import-cancel>Cancel</Button>
          <Button type="button" disabled={sourceBusy || !acknowledged || selectedIds.size === 0 || sourceState !== "ready"}
            onClick={() => void importSources()} data-source-import-submit>
            {sourceBusy && <LoadingGlyph className="h-4 w-4" />}
            {sourceBusy ? "Importing…" : `Import selected (${selectedIds.size})`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}
