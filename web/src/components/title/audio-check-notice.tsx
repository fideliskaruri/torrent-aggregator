import { useEffect, useRef, useState } from "react";
import { AudioLines, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/tf/confirm-dialog";
import { CurrentFilesConsent, useCurrentFilesConsent } from "@/components/tf/current-files-consent";
import { PlaybackUncheckedNote } from "@/components/tf/playback-unchecked-note";
import { PlaybackUncheckedError } from "@/lib/api/delete-refusal";
import { findAnotherCopy, keepBothCopies, keepNewCopy } from "@/lib/api/library-files";
import { audioCheckLabel, type AudioCheck } from "@/lib/library/audio-check";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { ButtonBody } from "./button-body";

type Busy = "find" | "keep-new" | "keep-both" | null;
type PendingKind = Exclude<Busy, null>;
type Confirmation = { fileId: string; generation: number; session: number; unchecked: string | null };

/** Shared film/episode replacement actions; an accepted command outlives its initiating view. */
export function useAudioCheckActions(check: AudioCheck, name: string, onChanged: () => void,
  keepBothFeedback: "inline" | "toast" = "inline") {
  const fileId = check.kind === "ok" ? null : check.fileId;
  const view = useRef({ fileId, generation: 0 });
  if (view.current.fileId !== fileId) view.current = { fileId, generation: view.current.generation + 1 };
  const generation = view.current.generation;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Only in-flight operations are retained. The ref closes the same-tick duplicate window;
  // the state supplies per-file feedback when the consumer switches A → B → A.
  const operations = useRef(new Map<string, { kind: PendingKind; token: symbol }>());
  const [pending, setPending] = useState<ReadonlyMap<string, PendingKind>>(() => new Map());
  const busy: Busy = fileId ? pending.get(fileId) ?? null : null;
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [failure, setFailure] = useState<{
    fileId: string; generation: number; kind: PendingKind; message: string;
  } | null>(null);
  const failureHere = failure?.fileId === fileId && failure.generation === generation ? failure : null;
  const nextSession = useRef(0);
  const confirmOpen = confirmation !== null && confirmation.fileId === fileId && confirmation.generation === generation;
  const unchecked = confirmOpen ? confirmation.unchecked : null;
  const consentScope = confirmOpen ? `${confirmation.fileId}:${confirmation.generation}:${confirmation.session}` : null;
  const [confirmCurrentFiles, setConfirmCurrentFiles] = useCurrentFilesConsent(consentScope);
  const isCurrentView = () => mounted.current && view.current.fileId === fileId && view.current.generation === generation;
  const sameConfirmation = (current: Confirmation | null, expected: Confirmation) =>
    current !== null && current.fileId === expected.fileId && current.generation === expected.generation &&
    current.session === expected.session;

  async function run(kind: PendingKind, action: () => Promise<void>, done: string,
    initiatingConfirmation?: Confirmation): Promise<boolean> {
    if (!fileId || operations.current.has(fileId)) return false;
    const token = Symbol(kind);
    operations.current.set(fileId, { kind, token });
    if (isCurrentView()) setFailure(null);
    setPending((current) => new Map(current).set(fileId, kind));
    try {
      await action();
      // The original callback refreshes the original consumer's authoritative facts.
      // It never retargets this command or closes whichever dialog is open later.
      onChanged();
      if (isCurrentView()) toast.success(done);
      return true;
    } catch (error) {
      if (error instanceof PlaybackUncheckedError && kind === "keep-new" && initiatingConfirmation) {
        if (isCurrentView()) setConfirmation((current) => sameConfirmation(current, initiatingConfirmation)
          ? { ...current!, unchecked: error.message } : current);
        return false;
      }
      if (kind !== "find") onChanged();
      if (isCurrentView()) {
        const message = error instanceof Error ? error.message : "Something went wrong. Try again.";
        if (kind === "find" || kind === "keep-both" && keepBothFeedback === "toast") toast.error(message);
        else setFailure({ fileId, generation, kind, message });
      }
      return false;
    } finally {
      if (operations.current.get(fileId)?.token === token) {
        operations.current.delete(fileId);
        if (mounted.current) setPending((current) => { const next = new Map(current); next.delete(fileId); return next; });
      }
    }
  }

  return {
    busy,
    canFind: check.kind === "wrong-audio" || check.kind === "failed",
    canChoose: check.kind === "ready",
    findAnother: () => {
      if (fileId) return run("find", () => findAnotherCopy(fileId, name), `Looking for another copy of ${name}`);
    },
    keepBoth: () => {
      if (fileId) return run("keep-both", () => keepBothCopies(fileId, name), `Keeping both copies of ${name}`);
    },
    askKeepNew: () => {
      if (!fileId || operations.current.has(fileId)) return;
      setFailure(null);
      setConfirmation({ fileId, generation, session: ++nextSession.current, unchecked: null });
    },
    dialog: (<>
      {!confirmOpen && keepBothFeedback === "inline" && failureHere?.kind === "keep-both" ? (
        <p role="alert" className="w-full text-xs text-destructive" data-replacement-finalize-error>{failureHere.message}</p>
      ) : null}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!open && busy === null && confirmation) setConfirmation((current) =>
            sameConfirmation(current, confirmation) ? null : current);
        }}
        title="Delete the old copy?"
        description={`The old copy of ${name} is deleted from disk. The new copy stays.`}
        variant="destructive"
        busy={busy === "keep-new"}
        confirmLabel={unchecked != null ? "Delete anyway" : "Delete old copy"}
        onConfirm={() => {
          if (!fileId || !confirmOpen || !confirmation) return;
          const initiating = confirmation;
          const anyway = initiating.unchecked != null;
          void run("keep-new", () => keepNewCopy(fileId, name, anyway, confirmCurrentFiles),
            `Deleted the old copy of ${name}`, initiating).then((ok) => {
            if (ok && isCurrentView()) setConfirmation((current) => sameConfirmation(current, initiating) ? null : current);
          });
        }}
      >
        {unchecked != null ? <PlaybackUncheckedNote message={unchecked} /> : null}
        <CurrentFilesConsent checked={confirmCurrentFiles} onCheckedChange={setConfirmCurrentFiles} disabled={busy !== null} />
        <p role={failureHere?.kind === "keep-new" ? "alert" : undefined}
          className="min-h-8 text-xs leading-4 text-destructive" data-replacement-finalize-error>
          {failureHere?.kind === "keep-new" ? failureHere.message : null}
        </p>
      </ConfirmDialog>
    </>),
  };
}

/** Film hero: one line saying what is wrong or in progress, with the next step beside it. */
export function AudioCheckNotice({
  check,
  name,
  onChanged,
  className,
  hideFindAction = false,
}: {
  check: AudioCheck;
  name: string;
  onChanged: () => void;
  className?: string;
  hideFindAction?: boolean;
}) {
  const actions = useAudioCheckActions(check, name, onChanged);
  const label = audioCheckLabel(check);
  if (!label) return null;
  const problem = check.kind === "wrong-audio" || check.kind === "failed";
  const BUTTON = "relative w-full min-w-0 md:w-auto";
  return (
    <div
      className={cn("flex w-full min-w-0 flex-col gap-2 md:w-auto md:flex-row md:flex-wrap md:items-center", className)}
      data-audio-check={check.kind}
    >
      <p
        role="status"
        className={cn(
          "flex min-h-10 min-w-0 items-center gap-2 text-[14px] font-medium",
          problem ? "text-destructive" : "text-foreground",
        )}
      >
        <AudioLines aria-hidden className={cn("size-4 shrink-0", problem ? "text-destructive" : "text-info")} />
        <span data-audio-check-text>{label}</span>
      </p>
      {actions.canFind && !hideFindAction ? (
        <Button
          type="button"
          size="lg"
          variant="outline"
          className={BUTTON}
          data-audio-find
          aria-busy={actions.busy === "find" || undefined}
          disabled={actions.busy !== null}
          aria-label={`${check.kind === "failed" ? "Try again" : "Find another source"} for ${name}`}
          onClick={actions.findAnother}
        >
          <ButtonBody pending={actions.busy === "find"} icon={<Search aria-hidden />}>
            {check.kind === "failed" ? "Try again" : "Find another source"}
          </ButtonBody>
        </Button>
      ) : null}
      {actions.canChoose ? (
        <>
          <Button
            type="button"
            size="lg"
            className={BUTTON}
            data-audio-keep-new
            disabled={actions.busy !== null}
            onClick={actions.askKeepNew}
          >
            Keep new
          </Button>
          <Button
            type="button"
            size="lg"
            variant="secondary"
            className={BUTTON}
            data-audio-keep-both
            aria-busy={actions.busy === "keep-both" || undefined}
            disabled={actions.busy !== null && actions.busy !== "keep-both"}
            aria-disabled={actions.busy !== null || undefined}
            onClick={actions.keepBoth}
          >
            <ButtonBody pending={actions.busy === "keep-both"} icon={null}>Keep both</ButtonBody>
          </Button>
        </>
      ) : null}
      {actions.dialog}
    </div>
  );
}
