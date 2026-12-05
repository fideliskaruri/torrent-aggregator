/**
 * Shared numeric control; Settings owns explicit saving, Downloads owns autosave.
 * Preserve raw typed drafts while adapting the existing numeric caller contract.
 */
import { useState } from "react";
import { NumberField } from "@/components/ui/number-field";

export const MIN_ACTIVE_DOWNLOADS = 1;
export const MAX_ACTIVE_DOWNLOADS = 20;

export function clampMaxActive(value: number, fallback: number): number {
  return Number.isFinite(value)
    ? Math.min(MAX_ACTIVE_DOWNLOADS, Math.max(MIN_ACTIVE_DOWNLOADS, Math.trunc(value)))
    : fallback;
}

export function MaxActiveDownloadsControl({
  value, onChange, variant = "field", id, describedBy, className,
}: {
  value: number;
  onChange: (next: number) => void;
  variant?: "field" | "inline";
  id?: string;
  describedBy?: string;
  className?: string;
}) {
  const textFor = (next: number) => Number.isFinite(next) ? String(next) : "";
  const [draft, setDraft] = useState(() => ({ external: value, text: textFor(value), emitted: value }));
  let current = draft;
  if (!Object.is(draft.external, value)) {
    current = { ...draft, external: value,
      text: Object.is(draft.emitted, value) ? draft.text : textFor(value) };
    setDraft(current);
  }
  const parsed = /^\d+$/.test(current.text) ? Number(current.text) : NaN;
  const invalid = current.text !== "" && (!Number.isInteger(parsed) ||
    parsed < MIN_ACTIVE_DOWNLOADS || parsed > MAX_ACTIVE_DOWNLOADS);
  return <div data-max-active-control={variant} className={className}>
    <NumberField id={id} label="Downloads at once" value={current.text}
      onValueChange={(text) => {
        const next = /^\d+$/.test(text) ? Number(text) : NaN;
        setDraft({ external: value, text, emitted: next });
        onChange(next);
      }}
      min={MIN_ACTIVE_DOWNLOADS} max={MAX_ACTIVE_DOWNLOADS} invalid={invalid}
      describedBy={describedBy} inputClassName={variant === "inline" ? "w-11" : "w-16"}
      className={variant === "inline" ? "align-middle" : undefined}
      inputAttrs={{ "data-max-active-downloads": "", "data-max-active-value": "" }}
      decrementAttrs={{ "data-max-active-dec": "", "aria-label": "One fewer download at once" }}
      incrementAttrs={{ "data-max-active-inc": "", "aria-label": "One more download at once" }} />
  </div>;
}
