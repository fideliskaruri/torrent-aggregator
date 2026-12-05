import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import {
  DOWNLOAD_LIMITS_CHANGED,
  readCachedDownloadLimits,
  readDownloadLimits,
  setMaxActiveDownloads,
  type DownloadLimits,
} from "@/lib/download-limits";
import { MIN_ACTIVE_DOWNLOADS, MAX_ACTIVE_DOWNLOADS } from "@/components/settings/max-active-downloads";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { useSseConnected } from "@/lib/live-events";

const SAVE_DELAY_MS = 400;
const REFRESH_MS = 60_000;
type Edit = { value: number; version: number; ready: boolean };
const valid = (value: number) => Number.isInteger(value) &&
  value >= MIN_ACTIVE_DOWNLOADS && value <= MAX_ACTIVE_DOWNLOADS;

/** One serial writer: raw invalid drafts never become writes or zero. */
export function useMaxActiveDownloads({ enabled, onSaved }: {
  enabled: boolean; onSaved: () => void;
}) {
  const cachedInitial = useRef<DownloadLimits | null | undefined>(undefined);
  if (cachedInitial.current === undefined) {
    cachedInitial.current = readCachedDownloadLimits();
  }
  const [limits, setLimits] = useState<DownloadLimits | null>(() => cachedInitial.current ?? null);
  const [settled, setSettled] = useState(() => cachedInitial.current != null);
  const [draft, setDraft] = useState<number | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const sseConnected = useSseConnected();
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pending = useRef<Edit | null>(null);
  const version = useRef(0);
  const writing = useRef(false);
  const readSequence = useRef(0);
  const saved = useRef<number | null>(null);
  const rawDraft = useRef<number | null>(null);
  const latest = useRef({ onSaved, enabled });
  latest.current = { onSaved, enabled };
  const flushRef = useRef<() => Promise<void>>(async () => {});

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const readVersion = version.current;
    const request = ++readSequence.current;
    const next = await readDownloadLimits(signal);
    if (signal?.aborted || !alive.current || request !== readSequence.current) return;
    setSettled(true);
    // Refresh the acknowledged baseline even while an unsaved draft is visible;
    // the separate draft still wins rendering and must not be mistaken for saved.
    if (!next || readVersion !== version.current || writing.current) return;
    saved.current = next.saved;
    setLimits(next);
  }, []);

  const flush = useCallback(async () => {
    if (writing.current || !pending.current?.ready) return;
    const edit = pending.current;
    pending.current = null;
    if (edit.value === saved.current) {
      if (edit.version === version.current) {
        rawDraft.current = null;
        if (alive.current) { setDraft(null); setStatus("saved"); }
      }
      return;
    }
    writing.current = true;
    const result = await setMaxActiveDownloads(edit.value);
    writing.current = false;
    if (result.ok) {
      saved.current = result.limits?.saved ?? edit.value;
      if (alive.current) {
        toast.dismiss("max-active-save");
        setLimits(previous => result.limits ?? (previous && {
          ...previous, saved: edit.value,
          effective: edit.value,
        }));
        latest.current.onSaved();
      }
      if (edit.version === version.current) {
        rawDraft.current = null;
        if (alive.current) { setDraft(null); setStatus("saved"); }
      }
    } else if (alive.current && latest.current.enabled && edit.version === version.current) {
      setStatus("error");
      // The failed draft stays in the field; retry the current value, never an
      // old closure after the user has edited it or left this owner.
      toast.error(result.message, { id: "max-active-save", action: {
        label: "Retry",
        onClick: () => {
          const value = rawDraft.current;
          if (!alive.current || !latest.current.enabled || value === null || !valid(value)) return;
          pending.current = { value, version: ++version.current, ready: true };
          setStatus("saving");
          void flushRef.current();
        },
      } });
    }
    // change() may have replaced this ref while the request was awaited.
    if ((pending.current as Edit | null)?.ready) void flushRef.current();
  }, []);
  flushRef.current = flush;

  const change = useCallback((value: number) => {
    if (!latest.current.enabled) return;
    const nextVersion = ++version.current;
    rawDraft.current = value;
    setDraft(value);
    setStatus(valid(value) ? "saving" : "idle");
    toast.dismiss("max-active-save");
    clearTimeout(timer.current);
    pending.current = valid(value) ? { value, version: nextVersion, ready: false } : null;
    if (pending.current) timer.current = setTimeout(() => {
      if (pending.current?.version === nextVersion) pending.current.ready = true;
      void flushRef.current();
    }, SAVE_DELAY_MS);
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
      if (pending.current) pending.current.ready = true;
      void flushRef.current();
    };
  }, []);
  useEffect(() => {
    if (!enabled) {
      clearTimeout(timer.current);
      pending.current = null;
      rawDraft.current = null;
      setDraft(null);
      setStatus("idle");
      return;
    }
    const abort = new AbortController();
    const changed = () => { void refresh(abort.signal); };
    window.addEventListener(DOWNLOAD_LIMITS_CHANGED, changed);
    void refresh(abort.signal);
    return () => {
      abort.abort();
      window.removeEventListener(DOWNLOAD_LIMITS_CHANGED, changed);
    };
  }, [enabled, refresh]);
  useVisiblePoll(() => refresh(), { intervalMs: REFRESH_MS, enabled: enabled && !sseConnected });

  return { limits, settled, value: draft ?? limits?.saved ?? null, status, change };
}
