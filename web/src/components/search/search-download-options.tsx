import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SeasonSwitcher } from "@/components/tf/season-switcher";
import { ButtonBody } from "@/components/title/button-body";
import { useApiQuery } from "@/hooks/use-api-query";
import { usePreferredQuality } from "@/components/title/use-preferred-quality";
import { QUALITY_CHOICES } from "@/components/title/quality-picker-state";
import { buildDetailUrl, buildExtrasUrl } from "@/components/title/title-url";
import type { TitleDetailPayload, TitleExtrasPayload } from "@/components/title/types";
import type { TitleResult } from "./group-titles";

export type SearchDownloadSelection = {
  season: number | null;
  /** null means whole season (or a film), not an empty episode selection. */
  episodes: number[] | null;
  preferredResolution: number;
};
export type SearchDownloadOutcome = { error?: string; failedEpisodes?: number[] };

/** Necessary choices live in the result, not in another modal or title-page detour. */
export function SearchDownloadOptions({ title, pending, onDownload, onCancel }: {
  title: TitleResult;
  pending: boolean;
  onDownload: (selection: SearchDownloadSelection) => Promise<SearchDownloadOutcome>;
  onCancel: () => void;
}) {
  const id = useId();
  const { preferredResolution, loaded } = usePreferredQuality();
  const [quality, setQuality] = useState<number | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [selection, setSelection] = useState<number[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const params = new URL(title.href!, window.location.origin).searchParams;
  const props = {
    workKey: title.key, title: title.name, year: title.year,
    mediaType: params.get("type") ?? title.mediaType,
    provider: params.get("provider"), providerId: params.get("providerId"),
    format: title.format,
  };
  const detail = useApiQuery<TitleDetailPayload>(title.isSeries ? buildDetailUrl({ ...props, season }) : null);
  const activeSeason = season ?? detail.data?.season ?? null;
  const extras = useApiQuery<TitleExtrasPayload>(title.isSeries && detail.data
    ? buildExtrasUrl(props, detail.data, activeSeason) : null);
  const seasons = [...new Set([
    ...(detail.data?.seasons.map((item) => item.season) ?? []),
    ...(extras.data?.seasons ?? []),
  ])].sort((a, b) => a - b);
  useEffect(() => {
    if (activeSeason === null && seasons.length) setSeason(seasons[0]);
  }, [activeSeason, seasons.join(",")]);
  const episodeNumbers = [...new Set([
    ...(detail.data?.season === activeSeason ? detail.data.episodes.map((item) => item.episode) : []),
    ...(extras.data?.episodes.map((item) => item.episode) ?? []),
  ])].sort((a, b) => a - b);
  const episodeMeta = new Map(extras.data?.episodes.map((item) => [item.episode, item]));
  const today = new Date().toISOString().slice(0, 10);
  const eligible = episodeNumbers.filter((number) => {
    const airDate = episodeMeta.get(number)?.airDate;
    return !airDate || airDate <= today;
  });
  const fetching = title.isSeries && (detail.loading || extras.loading);
  const readError = detail.error ?? extras.error;
  const selectedCount = selection?.length ?? eligible.length;
  const ready = loaded && (!title.isSeries || (!fetching && !readError && activeSeason !== null &&
    (selection === null || selectedCount > 0)));
  const downloadLabel = title.isSeries && selection !== null
    ? `Download ${selectedCount} episode${selectedCount === 1 ? "" : "s"}` : "Download";
  async function submit() {
    if (!ready || pending) return;
    setError(null);
    const result = await onDownload({
      season: title.isSeries ? activeSeason : null,
      episodes: title.isSeries ? selection : null,
      preferredResolution: quality ?? preferredResolution,
    });
    if (mounted.current && result.error) {
      setError(result.error);
      if (result.failedEpisodes) setSelection(result.failedEpisodes);
    }
  }
  return <section className="order-last w-full basis-full space-y-3 border-t border-border pt-3"
    aria-label={`Download options for ${title.name}`} data-search-download-options
    onKeyDown={(event) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault(); event.stopPropagation(); onCancel();
      }
    }}>
    <div className="grid gap-3 sm:grid-cols-2">
      {title.isSeries && (
        <FormField label="Season" htmlFor={`${id}-season`}>
          <SeasonSwitcher variant="select"
            value={activeSeason === null ? null : String(activeSeason)}
            onValueChange={(value) => { setSeason(Number(value)); setSelection(null); setError(null); }}
            disabled={pending || !seasons.length}
            placeholder={seasons.length ? "Choose a season" : "Loading seasons\u2026"}
            triggerAttrs={{ id: `${id}-season`, "aria-label": `Season for ${title.name}` }}
            triggerClassName="min-h-11 w-full" itemClassName="min-h-11"
            options={seasons.map((number) => ({ value: String(number), label: number === 0 ? "Specials" : `Season ${number}` }))} />
        </FormField>
      )}
      <FormField label="Quality" htmlFor={`${id}-quality`}>
        <Select value={String(quality ?? preferredResolution)} onValueChange={(value) => setQuality(Number(value))}
          disabled={pending || !loaded}>
          <SelectTrigger id={`${id}-quality`} aria-label={`Quality for ${title.name}`} className="min-h-11 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {QUALITY_CHOICES.map((item) => (
              <SelectItem key={item.value} value={String(item.value)} className="min-h-11">{item.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
    </div>
    {title.isSeries && <>
      {fetching && <p role="status" className="text-sm text-muted-foreground">Loading episodes…</p>}
      {readError && <div role="alert" className="text-sm text-destructive">
        <p>Couldn't load episodes. {readError}</p>
        <Button variant="ghost" onClick={() => { detail.refetch(); extras.refetch(); }}>Try again</Button>
      </div>}
      {!fetching && !readError && activeSeason !== null && <div className="space-y-1">
        <Label className="min-h-11 cursor-pointer gap-3 text-sm font-normal">
          <Checkbox checked={selection === null} disabled={pending}
            onCheckedChange={(checked) => setSelection(checked === true ? null : [])} />
          Whole season
        </Label>
        {episodeNumbers.length > 0 && <div className="max-h-56 overflow-y-auto rounded-md border border-border"
          aria-label="Episodes">
          {episodeNumbers.map((number) => {
            const meta = episodeMeta.get(number);
            const available = eligible.includes(number);
            return <Label key={number} className="min-h-11 cursor-pointer gap-3 px-3 py-2 text-sm font-normal">
              <Checkbox checked={available && (selection === null || selection.includes(number))}
                disabled={pending || !available} onCheckedChange={(checked) => setSelection((previous) => {
                  const next = new Set(previous ?? eligible);
                  if (checked === true) next.add(number); else next.delete(number);
                  return [...next].sort((a, b) => a - b);
                })} aria-label={`Episode ${number}`} />
              <span className="min-w-0 break-words">
                Episode {number}{meta?.name ? ` · ${meta.name}` : ""}{!available ? " · Not aired" : ""}
              </span>
            </Label>;
          })}
        </div>}
        {!episodeNumbers.length && <p className="text-xs text-muted-foreground">
          Episode list unavailable. You can queue the whole season.
        </p>}
      </div>}
    </>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex justify-end gap-2">
      <Button variant="ghost" className="min-h-11 min-w-20" onClick={onCancel} data-search-download-cancel>
        {pending ? "Close" : "Cancel"}
      </Button>
      <Button className="relative min-h-11" disabled={!ready} aria-disabled={pending} aria-busy={pending}
        aria-label={`${downloadLabel} for ${title.name}`}
        onClick={() => void submit()} data-search-download-confirm>
        <ButtonBody pending={pending} icon={null}>{downloadLabel}</ButtonBody>
      </Button>
    </div>
  </section>;
}
