import { useLayoutEffect, useState } from "react";
import { Plus } from "lucide-react";
import { ButtonBody } from "./button-body";
import type { TitleAutomationPreferences } from "./types";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { SeasonSwitcher } from "@/components/tf/season-switcher";
import {
  addQuestions,
  addSummary,
  defaultAnswers,
  parseStartPoint,
  type AddAnswers,
  type AddSubject,
} from "./add-to-library-questions";

export function AutomationPreferences({ preferences, compact = false }: {
  preferences?: TitleAutomationPreferences | null;
  compact?: boolean;
}) {
  return <dl data-automation-preferences className={compact
    ? "grid w-full grid-cols-2 gap-4 text-[13px]" : "space-y-3 text-[13px]"}>
    <div className="min-w-0 space-y-1">
      <dt className="font-medium text-foreground">Minimum quality</dt>
      <dd className="text-subtle-foreground">
        {preferences ? (preferences.resolutionFloor ?? preferences.preferredResolution) != null
          ? `${preferences.resolutionFloor ?? preferences.preferredResolution}p or higher`
          : "No minimum" : "Stored title minimum (unchanged)"}
      </dd>
    </div>
    <div className="min-w-0 space-y-1">
      <dt className="font-medium text-foreground">Destination</dt>
      {preferences?.storageRootOverrideId ? <>
        <dd className={`break-words ${preferences.storageRootOverridePath ? "text-subtle-foreground" : "text-warning"}`} data-automation-destination>
          {preferences.storageRootOverridePath ?? "Saved location unavailable"}
        </dd>
        <dd className="text-xs text-subtle-foreground">
          Uses this saved location only. If unavailable or full, auto-download waits rather than using another location.
        </dd>
      </> : <dd className="text-subtle-foreground">Existing title folders, then automatic storage locations.</dd>}
    </div>
  </dl>;
}

export function LibraryAddDialog({
  subject,
  title,
  open,
  onOpenChange,
  onAdd,
  busy,
  blockedReason,
  isMobile,
  onCloseAutoFocus,
  label = "Add to library",
  preferences,
  error,
}: {
  subject: AddSubject;
  title: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (answers: AddAnswers) => void;
  busy: boolean;
  /** Another accepted scope is settling; this draft remains editable. */
  blockedReason?: string;
  isMobile: boolean;
  onCloseAutoFocus: (event: Event) => void;
  /** Names the action in the heading and the confirm button. */
  label?: string;
  preferences?: TitleAutomationPreferences | null;
  error?: string | null;
}) {
  const [answers, setAnswers] = useState<AddAnswers>(defaultAnswers);
  const questions = addQuestions(subject);

  useLayoutEffect(() => {
    if (open) setAnswers(defaultAnswers());
  }, [open]);

  const addDescription = title?.trim()
    ? `Choose which episodes of ${title.trim()} to get and keep up with.`
    : "Choose which episodes to get and keep up with.";
  const selectedStart =
    answers.startPoint.kind === "season"
      ? `season:${answers.startPoint.season}`
      : answers.startPoint.kind;
  const pickStart = (value: string) => {
    if (busy) return;
    const next = parseStartPoint(value);
    if (next) setAnswers((current) => ({ ...current, startPoint: next }));
  };

  const questionPanel = (
    <div
      data-add-questions
      role="group"
      aria-label={`${label} options`}
      className="w-full min-w-0 space-y-4"
    >
      {questions.map((question) => {
        const main = question.options.filter((option) => !option.value.startsWith("season:"));
        const bySeason = question.options.filter((option) => option.value.startsWith("season:"));
        return (
          <fieldset key={question.id} data-question={question.id} disabled={busy} className="min-w-0 space-y-2">
            <legend className="mb-2 text-[13px] font-medium text-foreground">
              {question.prompt}
            </legend>
            <RadioGroup
              value={selectedStart}
              disabled={busy}
              onValueChange={pickStart}
              aria-label={question.prompt}
              className="gap-0"
            >
              <div className="grid gap-2 sm:grid-cols-2">
                {main.map((option) => (
                  <Label
                    key={option.value}
                    data-add-option={option.value}
                    className="relative min-h-[44px] cursor-pointer items-start gap-3 rounded-sm border border-border bg-background p-3 font-normal leading-normal transition-colors hover:border-input has-data-checked:border-brand has-data-checked:bg-brand-dim"
                  >
                    <RadioGroupItem value={option.value} className="mt-0.5" />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium text-foreground">
                        {option.label}
                      </span>
                      {option.hint ? (
                        <span className="mt-0.5 block text-[12px] text-subtle-foreground">
                          {option.hint}
                        </span>
                      ) : null}
                    </span>
                  </Label>
                ))}
              </div>
              {bySeason.length > 6 ? (
                <div className="space-y-2 pt-3">
                  <Label className="min-h-11 gap-3 text-[13px] font-normal">
                    <RadioGroupItem value={selectedStart.startsWith("season:") ? selectedStart : bySeason[0].value} />
                    From a season
                  </Label>
                  <SeasonSwitcher variant="select"
                    value={selectedStart.startsWith("season:") ? selectedStart : null}
                    onValueChange={pickStart} placeholder="Choose a season"
                    triggerAttrs={{ "aria-label": "Start from season", "data-add-season-select": "" }}
                    triggerClassName="min-h-11 w-full sm:max-w-56"
                    options={bySeason.map((option) => ({value: option.value, label: option.label.replace(/^From season /, "Season ")}))} />
                </div>
              ) : bySeason.length > 1 ? (
                <div className="pt-3">
                  <p className="mb-2 text-[12px] text-subtle-foreground">
                    Or start from a season
                  </p>
                  <SeasonSwitcher
                    variant="pills"
                    options={bySeason.map((option) => ({
                      value: option.value,
                      label: option.label.replace(/^From season /, "Season "),
                      attrs: { "data-add-option": option.value },
                    }))}
                  />
                </div>
              ) : null}
            </RadioGroup>
          </fieldset>
        );
      })}

      <AutomationPreferences preferences={preferences} />
      <p
        data-add-summary
        aria-live="polite"
        className="text-[12px] leading-relaxed text-subtle-foreground"
      >
        {blockedReason ?? addSummary(subject, answers).replace(/^Adding/, "Auto-download").replace("your library", "your Watchlist")}
      </p>
    </div>
  );

   const actions = <div className="space-y-2">
       <p role={error ? "alert" : "status"} data-add-feedback className="min-h-4 text-xs text-destructive">{error}</p>
       <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-row-reverse sm:items-center">
        <Button
          type="button"
          data-add-confirm
          aria-disabled={busy || Boolean(blockedReason)}
          aria-busy={busy || undefined}
          onClick={() => { if (!busy && !blockedReason) onAdd(answers); }}
          className="relative min-h-[44px] w-full sm:w-auto"
        >
          <ButtonBody pending={busy} icon={<Plus aria-hidden />}>{label}</ButtonBody>
        </Button>
        <Button
          type="button"
          variant="ghost"
          data-add-cancel
          onClick={() => onOpenChange(false)}
          className="min-h-[44px] w-full text-muted-foreground sm:w-auto sm:min-w-20"
        >
          {busy ? "Close" : "Cancel"}
        </Button>
       </div></div>
  ;

  return isMobile ? (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        data-add-library-dialog
        className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden rounded-t-xl p-0"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader className="shrink-0 space-y-1 border-b border-border p-4 pr-12">
          <SheetTitle>{label}</SheetTitle>
          <SheetDescription>{addDescription}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 overflow-y-auto p-4" data-add-scroll-body>{questionPanel}</div>
        <div className="shrink-0 border-t border-border p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]" data-add-actions>{actions}</div>
      </SheetContent>
    </Sheet>
  ) : (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-add-library-dialog
        className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <div className="shrink-0 space-y-1 border-b border-border p-5 pr-12">
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{addDescription}</DialogDescription>
        </div>
        <div className="min-h-0 overflow-y-auto p-5" data-add-scroll-body>{questionPanel}</div>
        <div className="shrink-0 border-t border-border p-5" data-add-actions>{actions}</div>
      </DialogContent>
    </Dialog>
  );
}
