import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { get, send } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ArrowUp,
  Check,
  Folder,
  FolderPlus,
  HardDrive,
  Home,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
export type FolderPickerEntry = {
  name: string;
  path: string;
  isDirectory: boolean;
}

export interface FolderPickerBodyProps {
  initialPath?: string;
  onClose: () => void;
  onSelect: (path: string) => void;
  onPathChange: (path: string) => void;
}

export default function FolderPickerBody({
  initialPath = "",
  onClose,
  onSelect,
  onPathChange,
}: FolderPickerBodyProps) {
  const [currentPath, setCurrentPath] = useState(initialPath);
  const [parent, setParent] = useState<string | null>(null);
  const [entries, setEntries] = useState<FolderPickerEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [validSelection, setValidSelection] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const createLock = useRef(false);
  const alive = useRef(true);
  const nameInput = useRef<HTMLInputElement>(null);
  const newFolderButton = useRef<HTMLButtonElement>(null);
  const returnCreateFocus = useRef(false);
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const requestedPath = useRef(initialPath);
  const invalidate = useCallback(() => {
    sequence.current += 1;
    controller.current?.abort();
    controller.current = null;
  }, []);

  const load = useCallback(async (path: string) => {
    const request = ++sequence.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    requestedPath.current = path;
    const current = () => sequence.current === request && !abort.signal.aborted;
    setValidSelection(false);
    setLoading(true);
    setError(null);
    try {
      const q = path ? `?path=${encodeURIComponent(path)}` : "";
      const res = await get(`/api/settings/browse-folders${q}`, { signal: abort.signal });
      const raw = await res.text();
      if (!raw.trim()) {
        throw new Error(
          `Empty response (${res.status}). Restart the app if this persists.`,
        );
      }
      let data: {
        error?: string;
        message?: string;
        path?: string;
        parent?: string | null;
        entries?: FolderPickerEntry[];
      };
      try {
        data = JSON.parse(raw) as typeof data;
      } catch {
        throw new Error(`Invalid server response (${res.status})`);
      }
      if (!res.ok) {
        throw new Error(
          data.message || data.error || "Failed to list folders",
        );
      }
      if (!current()) return;
      setValidSelection(Boolean(data.path));
      setCurrentPath(data.path ?? "");
      onPathChange(data.path ?? "");
      setParent(data.parent ?? null);
      setEntries(
        Array.isArray(data.entries)
          ? data.entries.filter((e) => e.isDirectory)
          : [],
      );
    } catch (err) {
      if (!current()) return;
      setError(err instanceof Error ? err.message : String(err));
      setEntries([]);
    } finally {
      if (current()) setLoading(false);
    }
  }, [onPathChange]);

  useEffect(() => {
    alive.current = true;
    // Folder entries are external filesystem state; fetching when the body mounts belongs in an effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(initialPath || "");
    return () => { alive.current = false; invalidate(); };
  }, [initialPath, load, invalidate]);

  const canSelect = validSelection && Boolean(currentPath) && !error;
  const showUp = parent !== null;
  const validName = folderName.trim() === folderName && folderName.length > 0 && folderName.length <= 240 &&
    !/[<>:"/\\|?*\u0000-\u001f]/.test(folderName) && !/[. ]$/.test(folderName) &&
    !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(folderName);
  useEffect(() => { if (newFolderOpen) nameInput.current?.focus(); }, [newFolderOpen]);
  useEffect(() => {
    if (!returnCreateFocus.current || creating || loading || newFolderOpen) return;
    returnCreateFocus.current = false;
    if (document.activeElement === document.body || document.activeElement?.hasAttribute("data-folder-picker"))
      newFolderButton.current?.focus({ preventScroll: true });
  }, [creating, loading, newFolderOpen]);

  async function createFolder() {
    if (!validName || !canSelect || loading || createLock.current) return;
    createLock.current = true;
    setCreating(true);
    setCreateError(null);
    try {
      const response = await send<{ ok?: boolean; path?: string }>("/api/settings/create-folder", {
        method: "POST", body: { parentPath: currentPath, name: folderName },
      });
      if (!alive.current) return;
      if (!response.ok) throw response.error ?? new Error("The folder could not be created.");
      if (response.data?.ok !== true || !response.data.path) throw new Error("Could not confirm the new folder. Browse again before retrying.");
      returnCreateFocus.current = Boolean(document.activeElement?.closest("[data-folder-create]"));
      setNewFolderOpen(false);
      setFolderName("");
      await load(response.data.path);
    } catch (cause) {
      if (alive.current) setCreateError(cause instanceof Error ? cause.message : "The folder could not be created.");
    } finally {
      createLock.current = false;
      if (alive.current) setCreating(false);
    }
  }

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? entries.filter((entry) => entry.name.toLowerCase().includes(q)) : entries;
  }, [entries, filter]);
  const clampedActive = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : -1;

  function navigate(path: string) {
    if (createLock.current) return;
    setNewFolderOpen(false);
    setCreateError(null);
    setFolderName("");
    setFilter("");
    setActiveIndex(0);
    void load(path);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">

        <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-2 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!showUp || loading || creating}
            onClick={() => navigate(parent ?? "")}
            className="min-h-11"
            title="Up one level"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            Up
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={loading || creating}
            onClick={() => navigate("")}
            className="min-h-11"
            title="Root / drives"
          >
            <Home className="h-3.5 w-3.5" />
            Root
          </Button>
          <Button ref={newFolderButton} type="button" variant="ghost" size="sm"
            className="ml-auto min-h-11" data-folder-new disabled={!canSelect || loading || creating}
            onClick={() => { setCreateError(null); setNewFolderOpen(true); }}>
            <FolderPlus aria-hidden className="size-4" />New folder
          </Button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          {newFolderOpen ? <form data-folder-create className="space-y-3 border-b border-border p-4"
            onSubmit={(event) => { event.preventDefault(); void createFolder(); }}>
            <Label htmlFor="new-folder-name">Folder name</Label>
            <Input ref={nameInput} id="new-folder-name" value={folderName} maxLength={240}
              readOnly={creating} aria-describedby="new-folder-feedback"
              onChange={(event) => { setFolderName(event.target.value); setCreateError(null); }} />
            <p id="new-folder-feedback" role={createError ? "alert" : "status"}
              className={`min-h-4 text-xs ${createError ? "text-destructive" : "text-subtle-foreground"}`}>
              {createError ?? (creating ? "Creating folder on the TorrentFlow server…" : "Creates a folder here on the TorrentFlow server.")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" className="min-h-11" data-folder-create-confirm
                aria-disabled={!validName || creating} aria-busy={creating || undefined}>
                Create folder
              </Button>
              <Button type="button" variant="ghost" className="min-h-11" disabled={creating}
                data-folder-create-cancel onClick={() => {
                  setNewFolderOpen(false); setFolderName(""); setCreateError(null);
                  newFolderButton.current?.focus({ preventScroll: true });
                }}>Cancel</Button>
            </div>
          </form> : null}
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-subtle-foreground text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading…
            </div>
          ) : error ? (
            <div className="space-y-3 px-4 py-8 text-center text-sm">
              <p role="alert" className="text-destructive">{error}</p>
              <Button type="button" variant="outline" onClick={() => void load(requestedPath.current)}>Try again</Button>
            </div>
          ) : (
            <div className="flex flex-col">
              {entries.length > 0 ? (
                <div className="border-b border-border px-3 py-2">
                  <Input
                    value={filter}
                    onChange={(event) => {
                      setFilter(event.target.value);
                      setActiveIndex(0);
                    }}
                    onKeyDown={(event) => {
                      if (filtered.length === 0) return;
                      if (event.key === "ArrowDown") {
                        event.preventDefault();
                        setActiveIndex((i) => Math.min(i + 1, filtered.length - 1));
                      } else if (event.key === "ArrowUp") {
                        event.preventDefault();
                        setActiveIndex((i) => Math.max(i - 1, 0));
                      } else if (event.key === "Enter" && clampedActive >= 0 && !creating) {
                        event.preventDefault();
                        navigate(filtered[clampedActive].path);
                      }
                    }}
                    placeholder="Filter folders…"
                    aria-label="Filter folders"
                    className="h-9 text-sm"
                  />
                </div>
              ) : null}
              {filtered.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-subtle-foreground">
                  {entries.length === 0 ? "No subfolders here" : "No matching folders"}
                </p>
              ) : (
                <ul role="listbox" aria-label="Folders" className="py-1">
                  {filtered.map((entry, idx) => {
                    const isDrive =
                      /^[a-zA-Z]:\\?$/.test(entry.path) ||
                      /^[a-zA-Z]:$/.test(entry.name);
                    const selected = idx === clampedActive;
                    return (
                      <li key={entry.path} role="option" aria-selected={selected}>
                        <button
                          type="button"
                          disabled={creating}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => navigate(entry.path)}
                          className={`flex w-full min-h-[44px] items-center gap-2.5 px-4 py-2.5 text-left text-sm text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50 lg:min-h-0 ${selected ? "bg-accent" : ""}`}
                        >
                          {isDrive ? (
                            <HardDrive className="h-4 w-4 shrink-0 text-brand-foreground" />
                          ) : (
                            <Folder className="h-4 w-4 shrink-0 text-info" />
                          )}
                          <span className="truncate font-mono text-[13px]">
                            {entry.name}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3 shrink-0">
          <Button type="button" variant="secondary" onClick={() => { invalidate(); onClose(); }}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!canSelect || loading || creating || newFolderOpen}
            onClick={() => {
              if (canSelect && !loading) { invalidate(); onSelect(currentPath); }
            }}
          >
            <Check className="h-3.5 w-3.5" />
            Use this folder
          </Button>
        </div>
    </div>
  );
}
