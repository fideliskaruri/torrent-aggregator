import { Component, Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useContextPanels } from "./context-panels";
import "./context-panels.css";

class ContentBoundary extends Component<{ children: ReactNode; retry: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <div className="p-6 space-y-4"><p role="alert">Could not open this panel.</p><Button onClick={this.props.retry}>Try again</Button></div> : this.props.children;
  }
}

export function ContextPanelHost() {
  const panels = useContextPanels();
  if (!panels?.panel) return null;
  return <OpenPanel key={panels.panel} />;
}

function OpenPanel() {
  const panels = useContextPanels()!;
  const [attempt, setAttempt] = useState(0);
  // A failed import can be retried without reloading or replacing the background page.
  const Body = useMemo(() => lazy(() => import("./context-panel-body")), [attempt]);
  const title = panels.importing ? "Import a folder" : panels.panel === "settings" ? "Settings" : "Notifications";
  useEffect(() => {
    if (panels.importing) document.querySelector<HTMLElement>("[data-context-panel-title]")?.focus({ preventScroll: true });
  }, [panels.importing]);
  return <Dialog open onOpenChange={(open) => { if (!open) panels.close(); }}>
    <DialogContent mobileFullscreen showCloseButton={false} className="context-panel" data-context-panel={panels.panel}
      onOpenAutoFocus={(event) => { event.preventDefault(); document.querySelector<HTMLElement>("[data-context-panel-title]")?.focus(); }}
      onCloseAutoFocus={panels.restoreFocus}>
      <header className="context-panel-header">
        {panels.importing && <Button variant="ghost" size="icon" onClick={panels.backFromImport} aria-label="Back to Settings"><ArrowLeft aria-hidden className="size-4" /></Button>}
        <DialogTitle data-context-panel-title tabIndex={-1} className="min-w-0 flex-1 text-lg font-semibold outline-none">{title}</DialogTitle>
        <Button variant="ghost" size="icon" onClick={panels.close} aria-label={`Close ${title}`}><X aria-hidden className="size-5" /></Button>
        <DialogDescription className="sr-only">{panels.panel === "settings" ? "Manage your preferences. Accepted changes remain saved when you close." : "Your download updates and items needing attention."}</DialogDescription>
      </header>
      <ContentBoundary key={attempt} retry={() => setAttempt((value) => value + 1)}>
        <Suspense fallback={<div className="p-6" role="status">Loading {title.toLowerCase()}…</div>}><Body /></Suspense>
      </ContentBoundary>
    </DialogContent>
  </Dialog>;
}
