import { Component, Suspense, lazy, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { Button } from "./button";
import { SkeletonBlock } from "./loading";
import { cn } from "@/lib/utils";
import { isChunkLoadError } from "@/lib/chunk-reload";

/** Body-only feedback. The caller's real frame owns title, Close and focus. */
export function DialogBodyLoading({ label, children, className }: { label: string; children?: ReactNode; className?: string }) {
  return <div role="status" aria-live="polite" aria-busy="true" className={cn("space-y-3 p-4", className)} data-dialog-body-loading>
    <p className="text-sm text-muted-foreground">{label}</p>
    <div aria-hidden className="space-y-3">{children ?? <>
      <SkeletonBlock className="h-20 w-full" />
      <SkeletonBlock className="h-20 w-full" />
      <SkeletonBlock className="h-20 w-full" />
    </>}</div>
  </div>;
}

class BodyBoundary extends Component<{ children: ReactNode; retry: () => void; chunkRecovery?: ReactNode }, { failed: boolean; error: unknown }> {
  state = { failed: false, error: null as unknown };
  static getDerivedStateFromError(error: unknown) { return { failed: true, error }; }
  render() {
    const recoverChunk = isChunkLoadError(this.state.error) && this.props.chunkRecovery != null;
    return this.state.failed ? <div className="space-y-3 p-4" data-dialog-body-error>
      <p role="alert" className="text-sm text-destructive">{recoverChunk
        ? "Some app files could not be loaded. Try again, or reload this view to get a fresh copy."
        : "Could not load these controls. Try again, or close this panel."}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-11" onClick={this.props.retry} data-dialog-body-retry>Try again</Button>
        {recoverChunk ? this.props.chunkRecovery : null}
      </div>
    </div> : this.props.children;
  }
}

/** Retry replaces only the rejected lazy body; never the surrounding frame. */
export function LazyDialogBody<P extends object>({ load, bodyProps, fallback, chunkRecovery }: {
  load: () => Promise<{ default: ComponentType<P> }>;
  bodyProps: P;
  fallback: ReactNode;
  /** Explicit, consumer-owned recovery; never reload an unrelated form automatically. */
  chunkRecovery?: ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const Body = useMemo(() => lazy(load), [load, attempt]);
  return <BodyBoundary key={attempt} retry={() => setAttempt((value) => value + 1)} chunkRecovery={chunkRecovery}>
    <Suspense fallback={fallback}><Body {...bodyProps} /></Suspense>
  </BodyBoundary>;
}
