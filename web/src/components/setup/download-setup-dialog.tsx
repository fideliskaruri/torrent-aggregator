import { FolderPicker } from "@/components/settings/folder-picker";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DialogBodyLoading, LazyDialogBody } from "@/components/ui/dialog-loading";
import { SkeletonBlock } from "@/components/ui/loading";
import type { DownloadSetupFormProps } from "./download-setup-form";

const loadForm = () => import("./download-setup-form");

export default function DownloadSetupDialog(props: DownloadSetupFormProps) {
  const { pickerOpen, setPickerOpen, folder, setFolder, onCancel } = props;
  return <>
    <Dialog open={!pickerOpen} onOpenChange={(next) => { if (!next && !pickerOpen) onCancel(); }}>
      <DialogContent className="gap-4 p-5 sm:max-w-md" data-download-setup>
        <DialogHeader className="pr-10">
          <DialogTitle>Where should downloads go?</DialogTitle>
          <DialogDescription>
            Pick a folder and how much space TorrentFlow may use. You only do
            this once, and you can change it later in Settings.
          </DialogDescription>
        </DialogHeader>
        <LazyDialogBody load={loadForm} bodyProps={props} fallback={
          <DialogBodyLoading label="Loading download folder and space limit…" className="p-0">
            <SkeletonBlock className="h-4 w-32" /><SkeletonBlock className="h-11 w-full" />
            <SkeletonBlock className="h-4 w-24" /><SkeletonBlock className="h-11 w-48" />
            <SkeletonBlock className="h-11 w-full" />
          </DialogBodyLoading>
        } />
      </DialogContent>
    </Dialog>
    {pickerOpen && <FolderPicker open initialPath={folder} title="Choose download folder"
      onClose={() => setPickerOpen(false)}
      onSelect={(path) => { setFolder(path); setPickerOpen(false); }} />}
  </>;
}
