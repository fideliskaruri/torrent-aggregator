import { createContext, useContext, useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { useCapabilities } from "@/lib/capabilities";
import { useSessionInfo } from "@/lib/session";
import { CONTEXT_PANEL_KEYS as PANEL_KEYS, shouldSkipContextPanelFocusReturn } from "./context-panel-navigation";

export type ContextPanel = "settings" | "notifications";
export const SETTINGS_SECTIONS = [
  ["downloads", "Downloads"], ["quality-language", "Quality & language"],
  ["sources-settings", "Sources"], ["jellyfin-settings", "Jellyfin"],
  ["remote-access", "Remote access"], ["desktop-app", "App"],
] as const;
export type SettingsSection = typeof SETTINGS_SECTIONS[number][0];

export function settingsSection(search: string, hash = ""): SettingsSection {
  const params = new URLSearchParams(search);
  const value = params.get("tf-settings-section") ?? hash.slice(1);
  if (SETTINGS_SECTIONS.some(([id]) => id === value)) return value as SettingsSection;
  // Legacy storage and connection entry points refer to the Downloads workspace.
  if (["folders", "connection"].includes(params.get("tab") ?? "")) return "downloads";
  return "downloads";
}

export function hasActiveModal() {
  return !!document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], dialog[open]');
}

type PanelController = {
  panel: ContextPanel | null;
  requested: ContextPanel | null;
  section: SettingsSection;
  importing: boolean;
  importPath: string;
  open: (panel: ContextPanel, event?: MouseEvent<HTMLAnchorElement>) => void;
  close: () => void;
  selectSection: (section: SettingsSection) => void;
  openImport: (path?: string) => void;
  backFromImport: () => void;
  restoreFocus: (event: Event) => void;
};
const Context = createContext<PanelController | null>(null);
export const useContextPanels = () => useContext(Context);

/** Router location is the only panel state. The live map proves owned entries, never history.idx. */
export function ContextPanelsProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const capabilities = useCapabilities();
  const session = useSessionInfo();
  const params = new URLSearchParams(location.search);
  const value = params.get("tf-panel");
  const requested = value === "settings" || value === "notifications" ? value : null;
  const direct = location.pathname === "/settings" || location.pathname.startsWith("/settings/") || location.pathname === "/notifications";
  const panel = direct ? null : requested === "settings" && (!session.known || !capabilities.canManage) ? null : requested;
  const entries = useRef(new Map<string, { opener: HTMLElement | null }>());
  const opener = useRef<HTMLElement | null>(null);
  const importOpener = useRef<HTMLElement | null>(null);
  const wasImporting = useRef(false);
  const closing = useRef<string | null>(null);
  useEffect(() => { closing.current = null; }, [location.key]);
  const state = (location.state ?? {}) as Record<string, unknown>;
  const token = typeof state.tfContextPanel === "string" ? state.tfContextPanel : "";
  const owned = entries.current.has(token);
  const depth = owned && state.tfContextDepth === 1 ? 1 : 0;
  const importing = panel === "settings" && params.get("tf-settings-tool") === "import";
  useEffect(() => {
    if (wasImporting.current && !importing && panel === "settings") {
      const target = importOpener.current?.isConnected ? importOpener.current : document.querySelector<HTMLElement>("[data-context-import-entry]");
      target?.focus({ preventScroll: true });
    }
    wasImporting.current = importing;
  }, [importing, panel]);

  function destination(next: URLSearchParams) {
    const search = next.toString();
    return `${location.pathname}${search ? `?${search}` : ""}${location.hash}`;
  }
  function write(next: URLSearchParams, replace = true, nextState = state) {
    void navigate(destination(next), { replace, preventScrollReset: true, state: nextState });
  }
  function close() {
    if (closing.current === location.key) return;
    closing.current = location.key;
    if (owned) {
      opener.current = entries.current.get(token)?.opener ?? null;
      void navigate(-(depth + 1));
    } else {
      const next = new URLSearchParams(location.search);
      PANEL_KEYS.forEach((key) => next.delete(key));
      const nextState = { ...state };
      delete nextState.tfContextPanel;
      delete nextState.tfContextDepth;
      write(next, true, nextState);
    }
  }
  function open(nextPanel: ContextPanel, event?: MouseEvent<HTMLAnchorElement>) {
    if (event && (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
    event?.preventDefault();
    if (hasActiveModal() || (nextPanel === "settings" && (!session.known || !capabilities.canManage))) return;
    if (location.pathname === `/${nextPanel}` || (nextPanel === "settings" && location.pathname.startsWith("/settings/"))) return;
    if (direct) { void navigate(`/${nextPanel}`); return; }
    const active = event?.currentTarget ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    opener.current = active;
    closing.current = null;
    const nextToken = crypto.randomUUID();
    entries.current.set(nextToken, { opener: active });
    if (entries.current.size > 64) entries.current.delete(entries.current.keys().next().value!);
    const next = new URLSearchParams(location.search);
    PANEL_KEYS.forEach((key) => next.delete(key));
    next.set("tf-panel", nextPanel);
    write(next, false, { ...state, tfContextPanel: nextToken, tfContextDepth: 0 });
  }
  function selectSection(section: SettingsSection) {
    const next = new URLSearchParams(location.search);
    next.set("tf-settings-section", section);
    write(next);
  }
  function openImport(path = "") {
    if (panel !== "settings" || importing) return;
    importOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const next = new URLSearchParams(location.search);
    next.set("tf-settings-tool", "import");
    if (path) next.set("tf-import-path", path); else next.delete("tf-import-path");
    write(next, false, { ...state, tfContextDepth: 1 });
  }
  function backFromImport() {
    if (owned && depth === 1) void navigate(-1);
    else {
      const next = new URLSearchParams(location.search);
      next.delete("tf-settings-tool"); next.delete("tf-import-path");
      write(next);
    }
  }
  function restoreFocus(event: Event) {
    event.preventDefault();
    // Inspect the committed document location, not a link's speculative click.
    if (shouldSkipContextPanelFocusReturn(
      new URL(`${location.pathname}${location.search}`, window.location.href).href,
      window.location.href,
    )) return;
    // A deliberate destination navigation owns focus, as does a newer child dialog.
    if (hasActiveModal()) return;
    const target = opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>(`[data-${requested === "notifications" ? "notification-bell" : "settings-trigger"}]`);
    target?.focus({ preventScroll: true });
  }
  return <Context.Provider value={{ panel, requested, section: settingsSection(location.search, location.hash), importing,
    importPath: params.get("tf-import-path") ?? "", open, close, selectSection, openImport, backFromImport,
    restoreFocus }}>{children}</Context.Provider>;
}
