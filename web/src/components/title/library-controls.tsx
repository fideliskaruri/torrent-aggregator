/** Saved membership, optional automation and owned files are independent facts. */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BellPlus, Bookmark, BookmarkCheck, Loader2, MoreHorizontal, Pause } from "lucide-react";
import { send as apiSend, type ApiResponse } from "@/lib/api";
import { removeSavedWatchlistItem, stopTitleAutomation, type SavedMembershipReply } from "@/lib/api/watchlist";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/tf/confirm-dialog";
import { useMediaQuery } from "@/hooks/use-media-query";
import { AutomationPreferences, LibraryAddDialog } from "./library-add-dialog";
import { addQuestions, answersToPayload, defaultAnswers, type AddAnswers } from "./add-to-library-questions";
import { ButtonBody } from "./button-body";
import type { TitleLibraryState } from "./types";

export interface LibraryControlsProps {
  workKey: string;
  library: TitleLibraryState;
  isSeries: boolean;
  gated: boolean;
  settled: boolean;
  seasons?: number[];
  releaseDate?: string | null;
  title?: string | null;
  onChanged: () => void;
  ownedShown?: boolean;
  compactMenu?: boolean;
  menuItems?: ReactNode;
}

type Action = "save" | "remove" | "enable" | "stop";
type Facts = {
  saved: boolean | undefined;
  savedId: string | null;
  savedRevision: string | null;
  enabled: boolean;
  automationRevision: string | null;
};
type Lifetime = { workKey: string; mounted: boolean };
type Operation = { owner: Lifetime; action: Action; scope: number; facts: Facts };
const validRevision = (value: string | null | undefined): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const readFacts = (library: TitleLibraryState): Facts => ({
  saved: library.saved,
  savedId: library.savedId ?? null,
  savedRevision: library.savedRevision ?? null,
  enabled: library.automation?.enabled ?? library.monitored,
  automationRevision: library.automation?.revision ?? library.automationRevision ?? null,
});
const sameFacts = (left: Facts, right: Facts) => left.saved === right.saved &&
  left.savedId === right.savedId && left.savedRevision === right.savedRevision &&
  left.enabled === right.enabled && left.automationRevision === right.automationRevision;
const sameIntent = (action: Action, left: Facts, right: Facts) => action === "enable" ? sameFacts(left, right)
  : action === "stop" ? left.enabled === right.enabled && left.automationRevision === right.automationRevision
  : left.saved === right.saved && left.savedId === right.savedId && left.savedRevision === right.savedRevision;

export function LibraryControls({ workKey, library, isSeries, gated, settled, seasons = [],
  releaseDate = null, title = null, onChanged,
  compactMenu = false, menuItems }: LibraryControlsProps) {
  const [action, setAction] = useState<Action | null>(null);
  const [asking, setAsking] = useState(false);
  const [enableError, setEnableError] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuSession = useRef(0);
  // Only an acknowledged response can bridge the interval before the title refresh arrives.
  const [acknowledged, setAcknowledged] = useState<{ base: Facts; value: Facts } | null>(null);
  const server = readFacts(library);
  const facts = acknowledged && sameFacts(server, acknowledged.base) ? acknowledged.value : server;
  const factsRef = useRef(facts);
  factsRef.current = facts;
  const serverRef = useRef(server);
  serverRef.current = server;
  const lifetime = useRef<Lifetime>({ workKey, mounted: false });
  const pending = useRef<Operation | null>(null);
  const scopeSession = useRef(0);
  const dialogOwner = useRef<Lifetime | null>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const automationButton = useRef<HTMLButtonElement>(null);
  const dialogTrigger = useRef<"membership" | "automation">("membership");
  const focusAction = useRef<Action>("save");
  const needsFocus = useRef(false);
  const isMobile = useMediaQuery("(max-width: 767px)");
  const subject = { isSeries, seasons, releaseDate };

  useLayoutEffect(() => {
    const owner: Lifetime = { workKey, mounted: true };
    lifetime.current = owner;
    pending.current = null;
    scopeSession.current++;
    dialogOwner.current = null;
    needsFocus.current = false;
    setAction(null);
    setAsking(false);
    setEnableError(null);
    setConfirmingRemove(false);
    setMenuOpen(false);
    menuSession.current++;
    setAcknowledged(null);
    return () => { owner.mounted = false; };
  }, [workKey]);

  useLayoutEffect(() => {
    if (!needsFocus.current || action !== null) return;
    needsFocus.current = false;
    if (document.activeElement !== document.body) return;
    (compactMenu ? menuButton.current : focusAction.current === "enable" || focusAction.current === "stop"
      ? automationButton.current ?? saveButton.current : saveButton.current)?.focus({ preventScroll: true });
  }, [action, facts.saved, facts.enabled, compactMenu]);

  const current = (operation: Operation) => operation.owner === lifetime.current && operation.owner.mounted;
  const busy = action !== null;
  const saved = facts.saved === true;
  const membershipKnown = typeof facts.saved === "boolean";
  const removable = saved && facts.savedId !== null && validRevision(facts.savedRevision);
  const automationKnown = validRevision(facts.automationRevision);
  const enableLabel = asking && facts.enabled ? saved ? "Update auto-download" : "Save and update auto-download"
    : saved ? "Enable auto-download" : "Save and auto-download";
  const automationLabel = facts.enabled ? "Stop auto-download" : enableLabel;
  const canOfferAutomation = facts.enabled || isSeries || gated;
  const subjectName = title ?? "this title";

  function acknowledge(value: Facts) {
    setAcknowledged({ base: serverRef.current, value });
  }

  async function run<T>(kind: Action, request: () => Promise<ApiResponse<T>>,
    accept: (data: T) => void, success: string): Promise<boolean> {
    if (pending.current !== null || !lifetime.current.mounted) return false;
    const operation: Operation = { owner: lifetime.current, action: kind, scope: scopeSession.current,
      facts: { ...factsRef.current } };
    const openedMenu = menuSession.current;
    pending.current = operation;
    setAction(kind);
    try {
      const response = await request();
      if (!current(operation)) return false;
      if (!response.ok) {
        if (response.status === 409) onChanged();
        throw response.error ?? new Error("This title could not be updated. Try again.");
      }
      if (response.data === null) throw new Error("Could not confirm the change. Refresh this title.");
      if (!sameIntent(kind, factsRef.current, operation.facts)) {
        onChanged();
        return true;
      }
      accept(response.data);
      if (menuSession.current === openedMenu) setMenuOpen(false);
      if (kind === "enable" && scopeSession.current === operation.scope) setAsking(false);
      if (kind === "remove" && scopeSession.current === operation.scope) setConfirmingRemove(false);
      needsFocus.current = true;
      focusAction.current = kind;
      toast.success(success);
      onChanged();
      return true;
    } catch (error) {
      if (current(operation)) {
        const message = error instanceof Error ? error.message : "Could not update this title.";
        if (kind === "enable" && scopeSession.current === operation.scope) setEnableError(message);
        else toast.error(message);
      }
      return false;
    } finally {
      if (pending.current === operation) {
        pending.current = null;
        if (current(operation)) setAction(null);
      }
    }
  }

  function acceptSaved(data: SavedMembershipReply, updateAutomation = false) {
    const item = data.item;
    if (item?.saved !== true || !item.savedId || !validRevision(item.savedRevision))
      throw new Error("Could not confirm saved membership. Refresh this title.");
    acknowledge({ ...factsRef.current, saved: true, savedId: item.savedId, savedRevision: item.savedRevision,
      ...(updateAutomation && item.automation && validRevision(item.automation.revision) ? {
        enabled: item.automation.enabled, automationRevision: item.automation.revision,
      } : {}) });
  }

  function save() {
    if (!membershipKnown || saved) return;
    const payload = { ...library.addPayload, workKey, status: "planned" };
    void run("save", () => apiSend<SavedMembershipReply>("/api/watchlist", { method: "POST", body: payload }),
      acceptSaved, "Saved to Watchlist");
  }

  function enable(chosen: AddAnswers) {
    const revision = factsRef.current.automationRevision;
    if (!validRevision(revision) || !membershipKnown || pending.current) return;
    setEnableError(null);
    // Enabling changes scope, not stored quality/destination. Omission also keeps
    // a newer preference saved elsewhere while this dialog was open.
    const { monitored, fromSeason, fromEpisode } = answersToPayload(chosen);
    const payload = { ...library.addPayload, workKey, ...(factsRef.current.saved ? {} : { status: "planned" }), monitored, fromSeason, fromEpisode,
      monitorMode: chosen.startPoint.kind === "now" ? "new" : "ongoing", automationRevision: revision };
    void run("enable", () => apiSend<SavedMembershipReply>("/api/watchlist", { method: "POST", body: payload }),
      (data) => {
        if (data.item?.automation?.enabled !== true || !validRevision(data.item.automation.revision))
          throw new Error("Could not confirm auto-download. Refresh this title.");
        acceptSaved(data, true);
      }, "Auto-download enabled");
  }

  function stop() {
    const captured = factsRef.current;
    if (!captured.enabled || !validRevision(captured.automationRevision)) return;
    void run("stop", () => stopTitleAutomation(workKey, captured.automationRevision!), (data) => {
      if (!data.ok || data.automation?.enabled !== false || !validRevision(data.automation.revision))
        throw new Error("Could not confirm that auto-download stopped. Refresh this title.");
      acknowledge({ ...factsRef.current, enabled: false, automationRevision: data.automation.revision });
    }, "Auto-download stopped. Queued downloads and files are kept.");
  }

  function remove() {
    const captured = factsRef.current;
    if (!captured.saved || !captured.savedId || !validRevision(captured.savedRevision)) return;
    void run("remove", () => removeSavedWatchlistItem(captured.savedId!, captured.savedRevision!), (data) => {
      if (!data.ok) throw new Error("Could not confirm removal. Refresh this title.");
      // A later save of the same deterministic ID must not be hidden by this old acknowledgement.
      if (factsRef.current.savedRevision !== captured.savedRevision) return;
      acknowledge({ ...factsRef.current, saved: false, savedId: null, savedRevision: null });
    }, "Removed from Watchlist");
  }

  function changeAsking(open: boolean) {
    scopeSession.current++;
    setEnableError(null);
    if (open) { dialogOwner.current = lifetime.current; dialogTrigger.current = "automation"; }
    setAsking(open);
  }

  function chooseAutomation() {
    if (pending.current?.action === "enable" && isSeries && !asking) { changeAsking(true); return; }
    if (facts.enabled) { stop(); return; }
    if (!automationKnown || !membershipKnown || pending.current) return;
    if (addQuestions(subject).length === 0) enable(defaultAnswers());
    else changeAsking(true);
  }

  function chooseRemoval() {
    if (!removable || pending.current) return;
    if (facts.enabled) {
      scopeSession.current++;
      dialogOwner.current = lifetime.current;
      dialogTrigger.current = "membership";
      setConfirmingRemove(true);
    } else remove();
  }

  function returnFocus(event: Event) {
    if (dialogOwner.current !== lifetime.current) return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest('[role="dialog"], [role="alertdialog"]')) return;
    const target = compactMenu ? menuButton.current : dialogTrigger.current === "automation"
      ? automationButton.current ?? saveButton.current : saveButton.current;
    if (target?.isConnected) { event.preventDefault(); target.focus({ preventScroll: true }); }
  }

  if (!isSeries && !settled && !facts.enabled) return null;
  const membershipLabel = saved ? "Saved" : "Save to Watchlist";
  const membershipDisabled = busy || !membershipKnown || (saved && !removable);
  const mayInspectPendingScope = action === "enable" && isSeries && !asking;
  const automationDisabled = busy && !mayInspectPendingScope || !automationKnown || (!facts.enabled && !membershipKnown);
  const membershipIcon = saved ? <BookmarkCheck aria-hidden /> : <Bookmark aria-hidden />;
  const automationIcon = facts.enabled ? <Pause aria-hidden /> : <BellPlus aria-hidden />;
  const membershipBusy = action === "save" || action === "remove" && !confirmingRemove;
  const automationBusy = action === "stop" || action === "enable" && !asking;

  return <div data-title-library className={compactMenu ? "inline-flex shrink-0" : "flex w-full min-w-0 flex-wrap items-center gap-2 md:w-auto"}>
    {!compactMenu && !isSeries && canOfferAutomation ?
      <div className="w-full" data-film-automation-preferences>
        <AutomationPreferences compact preferences={library.automationPreferences} />
      </div> : null}
    {compactMenu ? <DropdownMenu open={menuOpen} onOpenChange={(open) => { menuSession.current++; setMenuOpen(open); }}>
      <DropdownMenuTrigger asChild><Button ref={menuButton} variant="outline" size="icon" className="size-11"
        aria-label={`More actions for ${subjectName}`}><MoreHorizontal aria-hidden /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {menuItems}{menuItems ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem data-title-save={!saved || undefined} data-title-remove={saved || undefined}
          disabled={membershipDisabled} aria-busy={membershipBusy || undefined}
          onSelect={(event) => { if (!saved || !facts.enabled) event.preventDefault(); if (saved) chooseRemoval(); else save(); }}>
          {membershipBusy ? <Loader2 className="animate-spin" aria-hidden /> : membershipIcon}
          {saved ? "Remove from Watchlist" : "Save to Watchlist"}
        </DropdownMenuItem>
        {canOfferAutomation ? <DropdownMenuItem data-title-enable={!facts.enabled || undefined}
          data-title-stop={facts.enabled || undefined} disabled={automationDisabled}
          aria-busy={automationBusy || undefined}
          title={facts.enabled ? "Stops new automatic downloads. Queued downloads and files are kept." : undefined}
          onSelect={(event) => { if (facts.enabled) event.preventDefault(); chooseAutomation(); }}>
          {automationBusy ? <Loader2 className="animate-spin" aria-hidden /> : automationIcon}
          {automationLabel}
        </DropdownMenuItem> : null}
      </DropdownMenuContent>
    </DropdownMenu> : <>
      <Button ref={saveButton} type="button" size="sm" variant="secondary" aria-pressed={saved}
        aria-label={saved ? `Remove ${subjectName} from Watchlist` : `Save to Watchlist, ${subjectName}`}
        aria-busy={membershipBusy || undefined} disabled={membershipDisabled}
        data-title-save={!saved || undefined} data-title-remove={saved || undefined}
        title={saved ? "Remove from Watchlist" : undefined}
        onClick={saved ? chooseRemoval : save} className="relative min-h-11 w-full justify-center md:w-auto md:min-w-40">
        <ButtonBody pending={membershipBusy} icon={membershipIcon}>{membershipLabel}</ButtonBody>
      </Button>
      {canOfferAutomation ? <Button ref={automationButton} type="button" size="sm" variant="outline"
        disabled={automationDisabled && !automationBusy} aria-disabled={automationDisabled || undefined}
        aria-label={`${automationLabel}, ${subjectName}`} aria-busy={automationBusy || undefined}
        data-title-enable={!facts.enabled || undefined} data-title-stop={facts.enabled || undefined}
        title={facts.enabled ? "Stops new automatic downloads. Queued downloads and files are kept." : undefined}
        onClick={chooseAutomation} className="relative min-h-11 w-full justify-center md:w-auto md:min-w-44">
        <ButtonBody pending={automationBusy} icon={automationIcon}>{automationLabel}</ButtonBody>
      </Button> : null}
    </>}
    {!isSeries && !asking && enableError ? <p role="alert" className="w-full text-xs text-destructive" data-film-automation-error>{enableError}</p> : null}
    <LibraryAddDialog subject={subject} title={title} open={asking} onOpenChange={changeAsking}
      onAdd={enable} busy={action === "enable" && pending.current?.scope === scopeSession.current}
      blockedReason={action === "enable" && pending.current?.scope !== scopeSession.current ? "Finishing the previous change…" : undefined}
      isMobile={isMobile} onCloseAutoFocus={returnFocus}
      label={enableLabel} preferences={library.automationPreferences} error={enableError} />
    <ConfirmDialog open={confirmingRemove} onOpenChange={(open) => { scopeSession.current++; setConfirmingRemove(open); }}
      contentData={{ "data-remove-saved-dialog": true }} confirmData={{ "data-remove-saved-confirm": true }}
      onCloseAutoFocus={returnFocus} title="Remove from Watchlist?"
      description="Auto-download will stay on. Files and downloads are kept."
      confirmLabel="Remove from Watchlist" busy={action === "remove"} onConfirm={remove} />
  </div>;
}
