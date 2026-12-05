import { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DialogBodyLoading, LazyDialogBody } from "@/components/ui/dialog-loading";
import { SkeletonBlock } from "@/components/ui/loading";

export type { FolderPickerEntry } from "./folder-picker-body";
export interface FolderPickerProps {
  open: boolean;
  /** Starting path (absolute). Empty → drives on Windows / root on Unix. */
  initialPath?: string;
  onClose: () => void;
  onSelect: (path: string) => void;
  title?: string;
}
const loadBody = () => import("./folder-picker-body");

export function FolderPicker(props: FolderPickerProps) {
  return props.open ? <OpenFolderPicker key={props.initialPath ?? ""} {...props} /> : null;
}

function OpenFolderPicker({ title = "Choose folder", ...props }: FolderPickerProps) {
  const [shownPath, setShownPath] = useState(props.initialPath ?? "");
  return <Dialog open onOpenChange={(next) => { if (!next) props.onClose(); }}>
    <DialogContent showCloseButton={false} aria-label={title} data-folder-picker
      className="flex h-[min(85dvh,32rem)] max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <DialogTitle className="truncate text-sm font-medium text-foreground">{title}</DialogTitle>
          <DialogDescription className="mt-0.5 truncate font-mono text-xs text-subtle-foreground" title={shownPath || undefined}>
            {shownPath || "Select a drive or folder"}
          </DialogDescription>
        </div>
        <Button type="button" variant="ghost" size="icon-sm" onClick={props.onClose} className="min-h-11 min-w-11 shrink-0" aria-label="Close">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <LazyDialogBody load={loadBody} bodyProps={{
        initialPath: props.initialPath,
        onClose: props.onClose,
        onSelect: props.onSelect,
        onPathChange: setShownPath,
      }}
        fallback={<DialogBodyLoading label="Loading folder navigation…" className="flex-1">
          <SkeletonBlock className="h-9 w-40" />
          <SkeletonBlock className="h-11 w-full" /><SkeletonBlock className="h-11 w-full" /><SkeletonBlock className="h-11 w-full" />
          <SkeletonBlock className="h-11 w-full" />
        </DialogBodyLoading>} />
    </DialogContent>
  </Dialog>;
}
