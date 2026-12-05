import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { MaxActiveDownloadsControl, MIN_ACTIVE_DOWNLOADS, MAX_ACTIVE_DOWNLOADS } from "@/components/settings/max-active-downloads";
import { DownloadRecovery } from "@/components/settings/download-recovery";
import { SettingsDisclosure } from "@/components/settings/settings-disclosure";
import { StorageLocations } from "@/components/settings/storage-locations";
import type { SettingsPatch } from "./settings-types";
import { useSettingDraft } from "./use-setting-draft";
import { LoadingGlyph } from "@/components/ui/loading";

interface DownloadSettings {
  baseDownloadPath: string | null;
  maxActiveDownloads: number;
}

export function DownloadSettingsSection({
  settings,
  saving,
  busy,
  saved,
  onSave,
  error,
}: {
  settings: DownloadSettings;
  saving: boolean;
  busy: boolean;
  saved: boolean;
  onSave: (patch: SettingsPatch) => Promise<boolean>;
  error?: string;
}) {
  const [maxActive, setMaxActive] = useSettingDraft(settings.maxActiveDownloads, saving);
  const [open, setOpen] = useState(true);
  const saveRef = useRef<HTMLButtonElement>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const feedback = feedbackRef.current;
    if (error && feedback?.getClientRects().length &&
        document.activeElement === saveRef.current) {
      feedback.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [error]);
  const valid = Number.isInteger(maxActive) && maxActive >= MIN_ACTIVE_DOWNLOADS && maxActive <= MAX_ACTIVE_DOWNLOADS;
  const dirty = maxActive !== settings.maxActiveDownloads;
  const canSave = !saving && valid && dirty;

  return (
    <SettingsDisclosure
      id="downloads"
      title="Downloads"
      summary="Choose where downloads are stored and how many run at once."
      open={open}
      onToggle={() => setOpen((value) => !value)}
    >
      <div className="space-y-5" data-settings-downloads>
        <DownloadRecovery revision={settings.baseDownloadPath ?? undefined} />
        <StorageLocations />
        <FormField label="Downloads at once" htmlFor="max-active-downloads">
          <div className="flex flex-wrap items-center gap-3">
            <MaxActiveDownloadsControl
              id="max-active-downloads"
              value={maxActive}
              onChange={setMaxActive}
              className="max-w-fit"
              describedBy="downloads-settings-feedback"
            />
            <Button
              ref={saveRef}
              type="button"
              variant="outline"
              className="relative"
              aria-disabled={!canSave}
              aria-busy={busy}
              aria-label={busy ? "Saving downloads settings" : undefined}
              onClick={() => { if (canSave) void onSave({ maxActiveDownloads: maxActive }); }}
            >
              <span className={busy ? "invisible" : undefined}>Save</span>
              {busy && <LoadingGlyph className="absolute size-4" />}
            </Button>
          </div>
          <p className="text-xs text-subtle-foreground">
            The rest wait in line. Download now starts one right away.
          </p>
          <p ref={feedbackRef} id="downloads-settings-feedback" role={error ? "alert" : "status"}
            className={`min-h-4 scroll-my-1 text-xs ${error ? "text-destructive" : "text-subtle-foreground"}`}>
            {error || (!valid ? `Enter a whole number from ${MIN_ACTIVE_DOWNLOADS} to ${MAX_ACTIVE_DOWNLOADS}.` :
              busy ? "Saving…" : saved && !dirty ? "Saved" : "")}
          </p>
        </FormField>
      </div>
    </SettingsDisclosure>
  );
}
