import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type SetStateAction } from "react";
import { useSearchParams } from "react-router";
import { useDisplayPath } from "@/lib/features";
import { useDownloadSetup } from "@/components/setup/download-setup";
import { parseStoredBoolean, storedOneOf, usePersistedState } from "@/hooks/use-persisted-state";
import {
  DEFAULT_DOWNLOAD_SORT,
  DOWNLOAD_SORTS,
  type DownloadSort,
} from "./sort";
import { DEFAULT_DOWNLOAD_TAB, type DownloadTab } from "./media-filter";
import { downloadLinkFrom } from "./download-link";
import type { ClientTorrent } from "./types";
import type { SendError } from "@/lib/api-json";
import { useSessionInfo } from "@/lib/session";
import { useCapabilities } from "@/lib/capabilities";
import { createDeleteOutcomeOwner } from "./download-delete-outcomes";

// A single task, retained across Downloads route unmounts, never a history list.
const deleteOwner = createDeleteOutcomeOwner();
type DeletePrompt = { actor: string; rows: ClientTorrent[]; generation: number; mode?: boolean; operationId?: number };

/** A catalog title the server offers when it can't tell what an added torrent is. */
export interface TitleChoice {
  workKey: string;
  title: string;
  year?: number | null;
  kind?: string | null;
  poster?: string | null;
}

export type StatusFilter = "all" | "active" | "downloading" | "queued" | "waiting" | "ready" | "paused" | "attention";

export function useDownloadsPageState() {
  const displayPath = useDisplayPath();
  const { ensureDownloadSetup } = useDownloadSetup();
  const session = useSessionInfo();
  const capabilities = useCapabilities();
  const actor = session.known && capabilities.canManage ? JSON.stringify([session.via, session.email, session.role]) : null;
  const actorRef = useRef(actor);
  const actorEpoch = useRef(0);
  if (actorRef.current !== actor) actorEpoch.current++;
  actorRef.current = actor;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const result = useSyncExternalStore(deleteOwner.subscribe, deleteOwner.get, deleteOwner.get);
  const deleteResult = actor && result?.actor === actor ? result : null;
  const [deletePrompt, updateDeletePrompt] = useState<DeletePrompt | null>(null);
  const promptRef = useRef<DeletePrompt | null>(null);
  const generation = useRef(0);
  function prompt(rows: ClientTorrent[] | null) {
    const unique = rows?.length ? [...new Map(rows.map((row) => [row.transferId, row])).values()] : null;
    promptRef.current = unique && actorRef.current ? { actor: actorRef.current, rows: unique, generation: ++generation.current } : null;
    if (!rows?.length) generation.current++;
    updateDeletePrompt(promptRef.current);
  }
  function setPendingDelete(value: SetStateAction<ClientTorrent[] | null>) {
    const previous = promptRef.current?.rows ?? null;
    const rows = typeof value === "function" ? value(previous) : value;
    if (rows === previous) return;
    if (rows && deleteOwner.get()) return;
    prompt(rows);
  }
  const visibleDeletePrompt = deletePrompt?.actor === actor ? deletePrompt : null;
  const pendingDelete = visibleDeletePrompt?.rows ?? null;
  function beginDeleteOperation(rows: ClientTorrent[], deleteFiles: boolean, expectedGeneration?: number) {
    const entry = promptRef.current;
    const ownerActor = actorRef.current;
    if (!mounted.current || !ownerActor || !entry || entry.generation !== expectedGeneration ||
        entry.actor !== ownerActor || (entry.mode !== undefined && entry.mode !== deleteFiles)) return null;
    const requested = new Set(rows.map((row) => row.transferId));
    if (requested.size !== entry.rows.length || entry.rows.some((row) => !requested.has(row.transferId))) return null;
    const operation = deleteOwner.start(ownerActor, entry.rows, deleteFiles);
    if (!operation) return null;
    const ownEpoch = actorEpoch.current;
    entry.operationId = operation.id;
    return { operation, generation: entry.generation,
      isCurrentActor: () => mounted.current && actorRef.current === ownerActor && actorEpoch.current === ownEpoch,
      isCurrentView: () => mounted.current && actorRef.current === ownerActor && actorEpoch.current === ownEpoch && promptRef.current?.generation === entry.generation,
    };
  }
  function finishDeleteOperation(id: number) {
    if (promptRef.current?.operationId === id) {
      if (mounted.current) prompt(null);
      else promptRef.current = null;
    }
    deleteOwner.finish(id);
  }
  useEffect(() => { prompt(null); }, [actor]);
  const [openingHash, setOpeningHash] = useState<string | null>(null);
  const [findAnotherTorrent, setFindAnotherTorrent] = useState<ClientTorrent | null>(null);
  const [findingAnother, setFindingAnother] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [mediaTab, setMediaTab] = useState<DownloadTab>(DEFAULT_DOWNLOAD_TAB);
  const [sort, setSort] = usePersistedState<DownloadSort>(
    "tf-downloads-sort",
    DEFAULT_DOWNLOAD_SORT,
    storedOneOf(DOWNLOAD_SORTS),
  );
  const [openSeriesKey, setOpenSeriesKey] = useState<string | null>(null);
  const [selectedSeasonKey, setSelectedSeasonKey] = useState<string | null>(null);
  const [rawSendValue, setRawSendValue] = useState("");
  const [sendingRaw, setSendingRaw] = useState(false);
  const [rawSendError, setRawSendError] = useState<SendError | null>(null);
  const [titleChoices, setTitleChoices] = useState<TitleChoice[] | null>(null);
  const [addPanelOpen, setAddPanelOpen] = usePersistedState(
    "tf-downloads-add-open",
    false,
    parseStoredBoolean,
  );
  const rawSendInputRef = useRef<HTMLTextAreaElement>(null);
  const [deleteBusy, updateDeleteBusy] = useState<{ generation: number; action: "keep-files" | "delete-files" } | null>(null);
  const deleteAction = deleteBusy?.generation === visibleDeletePrompt?.generation ? deleteBusy?.action ?? null : null;
  function isDeletePromptCurrent(ownGeneration: number) {
    return mounted.current && actorRef.current === actor && promptRef.current?.generation === ownGeneration;
  }
  function setDeleteAction(action: "keep-files" | "delete-files" | null, ownGeneration: number) {
    if (isDeletePromptCurrent(ownGeneration)) updateDeleteBusy(action ? { generation: ownGeneration, action } : null);
  }
  function finishDeleteAction(ownGeneration: number) {
    if (mounted.current) updateDeleteBusy((previous) => previous?.generation === ownGeneration ? null : previous);
  }
  const deleting = deleteAction !== null;
  const [announcement, setAnnouncement] = useState("");
  const seriesDialogOpenerRef = useRef<HTMLElement | null>(null);
  const [openGroupTitle, setOpenGroupTitle] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const downloadLink = useMemo(() => downloadLinkFrom(searchParams), [searchParams]);
  const resolvedLinkRef = useRef<string | null>(null);
  const [linkedTransferId, setLinkedTransferId] = useState<string | null>(null);

  const toggleAddPanel = useCallback((open: boolean) => {
    setAddPanelOpen(open);
    if (open) requestAnimationFrame(() => rawSendInputRef.current?.focus());
  }, [setAddPanelOpen]);

  return {
    displayPath, ensureDownloadSetup, pendingDelete, setPendingDelete,
    deletePrompt: visibleDeletePrompt, deleteResult, deleteOwner, beginDeleteOperation, finishDeleteOperation,
    hasDeleteTask: !!actor && !!result,
    openingHash, setOpeningHash,
    findAnotherTorrent, setFindAnotherTorrent, findingAnother, setFindingAnother,
    selected, setSelected, filter, setFilter,
    statusFilter, setStatusFilter, mediaTab, setMediaTab, sort, setSort,
    openSeriesKey, setOpenSeriesKey, selectedSeasonKey, setSelectedSeasonKey,
    rawSendValue, setRawSendValue, sendingRaw, setSendingRaw,
    rawSendError, setRawSendError, titleChoices, setTitleChoices, addPanelOpen, toggleAddPanel, rawSendInputRef,
    deleting, deleteAction, setDeleteAction, finishDeleteAction, isDeletePromptCurrent, announcement, setAnnouncement,
    seriesDialogOpenerRef, openGroupTitle, setOpenGroupTitle,
    setSearchParams, downloadLink, resolvedLinkRef,
    linkedTransferId, setLinkedTransferId,
  };
}
