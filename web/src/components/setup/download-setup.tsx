/**
 * First-download setup, asked where the owner is instead of in Settings.
 *
 * A fresh install has no download folder or space limit, and the server
 * refuses a kept download until both exist. Rather than a toast that sends the
 * owner off to Settings and loses what they were doing, the first Download
 * opens this dialog with the same fields Settings uses, saves them, and lets
 * the download carry on.
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { get, send } from "@/lib/api";
import { invalidateDownloadPrefs } from "@/hooks/use-download-prefs";
import DownloadSetupDialog from "./download-setup-dialog";

const DEFAULT_SPACE_GB = "100";

interface SettingsPayload {
  settings?: {
    setupComplete?: boolean;
    baseDownloadPath?: string | null;
    savePath?: string | null;
    maxStorageGb?: number | null;
  };
  defaults?: { baseDownloadPath?: string };
  message?: string;
  error?: string;
}

interface DownloadSetupContextValue {
  /**
   * Resolves true once downloads have a folder and a space limit, asking the
   * owner first when they do not. False means the owner cancelled.
   * `recheck` skips the cached answer, for when the server just refused.
   */
  ensureDownloadSetup: (opts?: { recheck?: boolean }) => Promise<boolean>;
}

const DownloadSetupContext = createContext<DownloadSetupContextValue | null>(null);

// Outside the provider there is nothing to ask with, so the request goes ahead
// and the server's own refusal is what the owner sees.
const PASSTHROUGH: DownloadSetupContextValue = {
  ensureDownloadSetup: () => Promise.resolve(true),
};

export function useDownloadSetup(): DownloadSetupContextValue {
  return useContext(DownloadSetupContext) ?? PASSTHROUGH;
}

export function DownloadSetupProvider({ children }: { children: ReactNode }) {
  const ready = useRef(false);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const decide = useRef<((ok: boolean) => void) | null>(null);

  const [open, setOpen] = useState(false);
  const [folder, setFolder] = useState("");
  const [spaceGb, setSpaceGb] = useState(DEFAULT_SPACE_GB);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const settle = useCallback((ok: boolean) => {
    const resolve = decide.current;
    decide.current = null;
    setOpen(false);
    setPickerOpen(false);
    setSaving(false);
    resolve?.(ok);
  }, []);

  const ensureDownloadSetup = useCallback(
    ({ recheck = false }: { recheck?: boolean } = {}) => {
      if (ready.current && !recheck) return Promise.resolve(true);
      // Two Download presses before the first answer share one dialog.
      if (inFlight.current) return inFlight.current;
      const run = (async () => {
        let data: SettingsPayload;
        try {
          const res = await get("/api/settings/client");
          if (!res.ok) return true;
          data = (await res.json()) as SettingsPayload;
        } catch {
          // Can't tell, so don't block: the send reports its own failure.
          return true;
        }
        const s = data.settings;
        if (s?.setupComplete) {
          ready.current = true;
          return true;
        }
        ready.current = false;
        setFolder(
          s?.baseDownloadPath?.trim() ||
            s?.savePath?.trim() ||
            data.defaults?.baseDownloadPath ||
            "",
        );
        setSpaceGb(
          s?.maxStorageGb != null && s.maxStorageGb > 0
            ? String(s.maxStorageGb)
            : DEFAULT_SPACE_GB,
        );
        setError(null);
        setOpen(true);
        return new Promise<boolean>((resolve) => {
          decide.current = resolve;
        });
      })();
      inFlight.current = run;
      void run.finally(() => {
        inFlight.current = null;
      });
      return run;
    },
    [],
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    const path = folder.trim();
    const gb = Number(spaceGb);
    if (!path) {
      setError("Choose a download folder.");
      return;
    }
    if (!Number.isFinite(gb) || gb <= 0) {
      setError("Set a space limit above 0 GB.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await send("/api/settings/client", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseDownloadPath: path, maxStorageGb: gb }),
      });
      const data = (await res.json().catch(() => null)) as SettingsPayload | null;
      if (!res.ok || !data?.settings?.setupComplete) {
        setError(data?.message || data?.error || "Could not save these settings.");
        setSaving(false);
        return;
      }
      ready.current = true;
      invalidateDownloadPrefs();
      settle(true);
    } catch {
      setError("Could not reach TorrentFlow to save these settings.");
      setSaving(false);
    }
  }

  const value = useMemo(() => ({ ensureDownloadSetup }), [ensureDownloadSetup]);

  return (
    <DownloadSetupContext.Provider value={value}>
      {children}
      {open ? (
          <DownloadSetupDialog folder={folder} setFolder={setFolder}
            spaceGb={spaceGb} setSpaceGb={setSpaceGb}
            pickerOpen={pickerOpen} setPickerOpen={setPickerOpen}
            saving={saving} error={error} onSave={save} onCancel={() => settle(false)} />
      ) : null}
    </DownloadSetupContext.Provider>
  );
}
