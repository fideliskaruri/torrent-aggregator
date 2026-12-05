import { SettingsContent } from "@/app/settings/page";
import { NotificationsContent } from "@/app/notifications/page";
import { FolderImport } from "@/components/library/folder-import";
import { useContextPanels } from "./context-panels";

export default function ContextPanelBody() {
  const panels = useContextPanels()!;
  if (panels.panel === "notifications") return <div className="context-panel-scroll"><NotificationsContent presentation="panel" /></div>;
  return <>
    <div hidden={panels.importing} className="context-settings-frame"><SettingsContent presentation="panel" section={panels.section} onSectionChange={panels.selectSection} onImport={() => panels.openImport()} /></div>
    {panels.importing && <div className="context-panel-scroll"><FolderImport initialPath={panels.importPath} readPathFromQuery={false} /></div>}
  </>;
}
