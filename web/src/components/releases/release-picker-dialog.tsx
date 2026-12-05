import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DialogBodyLoading, LazyDialogBody } from "@/components/ui/dialog-loading";
import { PICK_RELEASE_LABEL, releasePickSubject, type ReleasePickTarget } from "./release-picker-store";

const loadBody = () => import("./release-picker-body");

/** Actual source-picker frame; neither loading nor Retry replaces this owner. */
export function ReleasePickerDialog({ target, onClose }: { target: ReleasePickTarget; onClose: () => void }) {
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent mobileFullscreen className="sm:h-[min(80dvh,46rem)] sm:max-w-2xl" data-release-picker>
      <DialogHeader className="shrink-0 border-b border-border px-4 pb-3 pt-4 pr-14 sm:px-5">
        <DialogTitle>{target.replaceMediaFileId ? "Change source" : PICK_RELEASE_LABEL}</DialogTitle>
        <DialogDescription className="break-words">{releasePickSubject(target)}</DialogDescription>
        {target.replaceMediaFileId ? <p className="text-[13px] text-muted-foreground" data-replacement-keeps-file>Your existing copy is kept.</p> : null}
      </DialogHeader>
      <LazyDialogBody load={loadBody} bodyProps={{ target, onClose }}
        fallback={<DialogBodyLoading label="Loading release search and source cards…" />} />
    </DialogContent>
  </Dialog>;
}
