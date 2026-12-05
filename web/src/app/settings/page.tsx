import { Link, useLocation, useNavigate } from "react-router";
import { useEffect, useState } from "react";
import { HardDrive } from "lucide-react";
import { PageQueryBoundary } from "@/components/tf/page-query-boundary";
import { TfPageHeader } from "@/components/tf/page-header";
import { PageSkeletonFrame, SkeletonBlock } from "@/components/ui/loading";
import { Button } from "@/components/ui/button";
import { DesktopSection } from "@/components/settings/desktop-section";
import { JellyfinSettings } from "@/components/settings/jellyfin-settings";
import { RemoteAccessSection } from "@/components/settings/remote-access-section";
import { SourcesSettings } from "@/components/settings/sources-settings";
import { DownloadSettingsSection } from "./download-settings-section";
import { QualitySettingsSection } from "./quality-settings-section";
import { useSettings } from "./use-settings";
import { SettingsPresentation } from "@/components/settings/settings-disclosure";
import { SETTINGS_SECTIONS, settingsSection, type SettingsSection } from "@/components/layout/context-panels";
import { settingsSectionPrefetchHandlers } from "@/lib/prefetch";

export default function SettingsPage() {
  const location = useLocation();
  const navigate = useNavigate();
  return <SettingsContent section={settingsSection(location.search, location.hash)}
    onSectionChange={(section) => {
      const params = new URLSearchParams(location.search);
      params.set("tf-settings-section", section);
      void navigate({ pathname: location.pathname, search: `?${params}`, hash: location.hash },
        { replace: true, preventScrollReset: true });
    }} />;
}

/** The complete Settings workspace, shared by route and contextual presentation. */
export function SettingsContent({ presentation = "page", section = "downloads", onSectionChange, onImport }: {
  presentation?: "page" | "panel";
  section?: SettingsSection;
  onSectionChange?: (section: SettingsSection) => void;
  onImport?: () => void;
}) {
  const { query, save, saving, savingArea, savedArea, saveError } = useSettings();
  const [visited, setVisited] = useState<Set<SettingsSection>>(() => new Set([section]));
  useEffect(() => { setVisited((current) => current.has(section) ? current : new Set([...current, section])); }, [section]);
  const panel = presentation === "panel";
  const frameClass = panel ? "p-5" : "container-app settings-route-frame";

  return (
    <PageQueryBoundary
      query={query}
      skeleton={(visible) => <SettingsSkeleton visible={visible} panel={panel} />}
      errorTitle="Could not load your settings"
      errorMessage={(error) => `${error} Try again to reload your saved values.`}
      frame={(node) => <div className={frameClass}>{node}</div>}
    >
      {(settings) => (
        <SettingsPresentation.Provider value="panel">
        <div className={panel ? "settings-workspace" : frameClass}>
          {!panel && <TfPageHeader
            className="settings-route-header"
            title="Settings"
            description="Choose where downloads go and set your preferences."
            meta={
              <Button asChild variant="link" className="h-auto min-h-11 px-0">
                <Link to="/settings/library">
                  <HardDrive aria-hidden="true" className="size-4" />
                  Import a folder
                </Link>
              </Button>
            }
          />}
          <div className="settings-workspace">
          <nav className="settings-category-rail" aria-label="Settings categories">{SETTINGS_SECTIONS.map(([id, title]) => <button key={id} type="button" aria-current={section === id ? "true" : undefined} {...settingsSectionPrefetchHandlers(id)} onClick={() => onSectionChange?.(id)}>{title}</button>)}</nav>
          <div className="settings-category-body">
          <div className="space-y-5">
          {!settings.setupComplete && section === "downloads" ? (
            <div role="status" className="rounded-lg border border-brand/30 bg-brand-dim p-3 text-sm">
              Add a storage location before your first download.
            </div>
          ) : null}
          {(visited.has("downloads") || section === "downloads") && <div hidden={section !== "downloads"}>
          {panel && <div className="mb-4 flex justify-end"><Button variant="link" data-context-import-entry onClick={onImport}><HardDrive aria-hidden className="size-4" />Import a folder</Button></div>}
          <DownloadSettingsSection
            settings={settings}
            saving={saving}
            busy={savingArea === "downloads"}
            saved={savedArea === "downloads"}
            onSave={save}
            error={saveError?.area === "downloads" ? saveError.message : undefined}
          /></div>}
          {(visited.has("quality-language") || section === "quality-language") && <div hidden={section !== "quality-language"}><QualitySettingsSection
            settings={settings}
            saving={saving}
            busy={savingArea === "quality"}
            saved={savedArea === "quality"}
            onSave={save}
            error={saveError?.area === "quality" ? saveError.message : undefined}
          /></div>}
          {(visited.has("sources-settings") || section === "sources-settings") && <div hidden={section !== "sources-settings"}><SourcesSettings /></div>}
          {(visited.has("jellyfin-settings") || section === "jellyfin-settings") && <div hidden={section !== "jellyfin-settings"}><JellyfinSettings /></div>}
          {(visited.has("remote-access") || section === "remote-access") && <div hidden={section !== "remote-access"}><RemoteAccessSection /></div>}
          {(visited.has("desktop-app") || section === "desktop-app") && <div hidden={section !== "desktop-app"}><DesktopSection /></div>}
          </div></div></div>
        </div>
        </SettingsPresentation.Provider>
      )}
    </PageQueryBoundary>
  );
}

function SettingsSkeleton({ visible, panel = false }: { visible: boolean; panel?: boolean }) {
  const show = panel || visible;
  return (
    <PageSkeletonFrame
      aria-label="Loading settings"
      className={`${panel ? "settings-workspace w-full" : "container-app settings-route-frame"} transition-opacity duration-150 ${show ? "" : "opacity-0"}`}
    >
      <h1 className="sr-only">Settings</h1>
      <div className={panel ? "settings-workspace" : "settings-workspace min-h-0 flex-1"}>
        <div className="settings-category-rail" aria-hidden>
          {Array.from({ length: 6 }, (_, i) => (
            <SkeletonBlock key={i} className="h-9 w-24 md:w-full rounded-md" />
          ))}
        </div>
        <div className="settings-category-body">
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-muted/35 space-y-3 p-4">
              <SkeletonBlock className="h-5 w-40" />
              <SkeletonBlock className="h-10 w-full" />
              <SkeletonBlock className="h-10 w-48 max-w-full" />
            </div>
            <div className="rounded-lg border border-border bg-muted/35 space-y-3 p-4">
              <SkeletonBlock className="h-5 w-36" />
              <SkeletonBlock className="h-10 w-full" />
            </div>
          </div>
        </div>
      </div>
    </PageSkeletonFrame>
  );
}
