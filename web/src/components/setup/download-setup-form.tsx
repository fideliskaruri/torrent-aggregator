import type { FormEvent } from "react";
import { AlertTriangle } from "lucide-react";
import { detectUnsafeDownloadPath, unsafeDownloadPathMessage } from "@/app/settings/download-path-safety";
import { DownloadLocationFields } from "@/components/settings/download-location-fields";
import { Button } from "@/components/ui/button";
import { LoadingGlyph } from "@/components/ui/loading";

export interface DownloadSetupFormProps {
  folder: string;
  setFolder: (value: string) => void;
  spaceGb: string;
  setSpaceGb: (value: string) => void;
  pickerOpen: boolean;
  setPickerOpen: (value: boolean) => void;
  saving: boolean;
  error: string | null;
  onSave: (event: FormEvent) => Promise<void>;
  onCancel: () => void;
}

export default function DownloadSetupForm({ folder, setFolder, spaceGb, setSpaceGb,
  setPickerOpen, saving, error, onSave, onCancel }: DownloadSetupFormProps) {
  const safety = detectUnsafeDownloadPath(folder);
  return <form onSubmit={(e) => void onSave(e)} className="space-y-4">
            <DownloadLocationFields
              idPrefix="setup-"
              folder={folder}
              onFolderChange={setFolder}
              onBrowse={() => setPickerOpen(true)}
              spaceGb={spaceGb}
              onSpaceGbChange={setSpaceGb}
            />
            {safety.unsafe ? (
              <p className="flex items-start gap-2 text-xs leading-relaxed text-brand-foreground">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {unsafeDownloadPathMessage(safety.reasons)}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving} data-download-setup-save>
                {saving ? <LoadingGlyph className="h-4 w-4" /> : null}
                Save and download
              </Button>
            </div>
    </form>;
}
