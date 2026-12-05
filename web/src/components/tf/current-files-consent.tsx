import { useCallback, useEffect, useId, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";

/** Consent belongs to one visible deletion selection, never the next dialog or scope. */
export function useCurrentFilesConsent(scope: string | null) {
  const [consent, setConsent] = useState<{ scope: string; checked: boolean } | null>(null);
  useEffect(() => { setConsent(null); }, [scope]);
  const setChecked = useCallback((checked: boolean) => {
    setConsent(scope === null ? null : { scope, checked });
  }, [scope]);
  return [scope !== null && consent?.scope === scope && consent.checked, setChecked] as const;
}

export function CurrentFilesConsent({ checked, onCheckedChange, disabled = false }: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return <div className="rounded-md border border-border p-3" data-current-files-consent>
    <div className="flex min-h-11 items-start gap-3">
      <Checkbox id={id} checked={checked} disabled={disabled} className="mt-3"
        onCheckedChange={(value) => onCheckedChange(value === true)} />
      <label htmlFor={id} className="min-h-11 flex-1 cursor-pointer py-2 text-sm font-medium">
        Delete the files currently at these saved paths
      </label>
    </div>
    <p className="text-xs text-muted-foreground">
      For older records or changed files, this skips matching against the saved version. The files currently there will be deleted. This cannot be undone.
    </p>
  </div>;
}
