import { Component, Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { SkeletonBlock } from "@/components/ui/loading";
import { useContextPanels } from "./context-panels";
import "./context-panels.css";

const loadPanelBody = () => import("./context-panel-body");
/** Hoisted outside OpenPanel so opening Settings or Notifications never re-suspends a cached chunk. */
const DefaultContextPanelBody = lazy(loadPanelBody);

class ContentBoundary extends Component<{ children: ReactNode; retry: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? (
      <div className="p-6 space-y-4">
        <p role="alert">Could not open this panel.</p>
        <Button onClick={this.props.retry}>Try again</Button>
      </div>
    ) : this.props.children;
  }
}

export function ContextPanelHost() {
  const panels = useContextPanels();
  if (!panels?.panel) return null;
  return <OpenPanel key={panels.panel} />;
}

function PanelFallback({ panel }: { panel: "settings" | "notifications" }) {
  if (panel === "settings") {
    return (
      <div className="context-settings-frame" role="status" aria-busy="true" aria-label="Loading settings">
        <div className="settings-workspace">
          <div className="settings-category-rail" aria-hidden>
            {Array.from({ length: 6 }, (_, i) => (
              <SkeletonBlock key={i} className="h-9 w-24 md:w-full rounded-md" />
            ))}
          </div>
          <div className="settings-category-body">
            <div className="space-y-4">
              <div className="rounded-lg border border-border bg-muted/35 p-4 space-y-3">
                <SkeletonBlock className="h-5 w-40" />
                <SkeletonBlock className="h-10 w-full" />
                <SkeletonBlock className="h-10 w-52 max-w-full" />
              </div>
              <div className="rounded-lg border border-border bg-muted/35 p-4 space-y-3">
                <SkeletonBlock className="h-5 w-36" />
                <SkeletonBlock className="h-10 w-full" />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="context-panel-scroll space-y-2.5" role="status" aria-busy="true" aria-label="Loading notifications">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-start gap-3 rounded-lg border border-border bg-muted/35 p-3.5" aria-hidden>
          <SkeletonBlock className="size-9 shrink-0 rounded-md" />
          <div className="min-w-0 flex-1 space-y-2">
            <SkeletonBlock className="h-4 w-48 max-w-full" />
            <SkeletonBlock className="h-3.5 w-72 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function OpenPanel() {
  const panels = useContextPanels()!;
  const [attempt, setAttempt] = useState(0);
  // Use the module-level lazy component on normal opens; only create a fresh one when retrying an import failure.
  const Body = useMemo(() => (attempt === 0 ? DefaultContextPanelBody : lazy(loadPanelBody)), [attempt]);
  const title = panels.importing ? "Import a folder" : panels.panel === "settings" ? "Settings" : "Notifications";
  useEffect(() => {
    if (panels.importing) document.querySelector<HTMLElement>("[data-context-panel-title]")?.focus({ preventScroll: true });
  }, [panels.importing]);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) panels.close(); }}>
      <DialogContent
        mobileFullscreen
        showCloseButton={false}
        className="context-panel"
        data-context-panel={panels.panel}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.querySelector<HTMLElement>("[data-context-panel-title]")?.focus();
        }}
        onCloseAutoFocus={panels.restoreFocus}
      >
        <header className="context-panel-header">
          {panels.importing && (
            <Button variant="ghost" size="icon" onClick={panels.backFromImport} aria-label="Back to Settings">
              <ArrowLeft aria-hidden className="size-4" />
            </Button>
          )}
          <DialogTitle data-context-panel-title tabIndex={-1} className="min-w-0 flex-1 text-lg font-semibold outline-none">
            {title}
          </DialogTitle>
          <Button variant="ghost" size="icon" onClick={panels.close} aria-label={`Close ${title}`}>
            <X aria-hidden className="size-5" />
          </Button>
          <DialogDescription className="sr-only">
            {panels.panel === "settings"
              ? "Manage your preferences. Accepted changes remain saved when you close."
              : "Your download updates and items needing attention."}
          </DialogDescription>
        </header>
        <ContentBoundary key={attempt} retry={() => setAttempt((value) => value + 1)}>
          <Suspense fallback={<PanelFallback panel={panels.panel!} />}>
            <Body />
          </Suspense>
        </ContentBoundary>
      </DialogContent>
    </Dialog>
  );
}
