import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatBytes } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  removeStorageRoot,
  reorderStorageRoots,
  updateStorageRoot,
  type StorageRoot,
} from "@/lib/api/storage";
import { StorageLocationDialog, type StorageDialogTarget } from "./storage-location-dialog";
import { CleanupSheet } from "./cleanup-sheet";
import { useStorageRoots } from "./use-storage-roots";
export { useStorageRoots } from "./use-storage-roots";

const STATUS: Record<"online" | "offline", { label: string; className: string }> = {
  online: { label: "Online", className: "bg-success/15 text-success" },
  offline: { label: "Offline", className: "bg-destructive/15 text-destructive" },
};

function move<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function sameOrder(a: StorageRoot[], b: StorageRoot[]) {
  return a.length === b.length && a.every((root, index) => root.id === b[index].id);
}

const automatic = (root: StorageRoot) => root.automaticPlacementAllowed !== false;

/** Reorder only automatic slots, retaining the latest facts and every manual location. */
function withAutomaticOrder(current: StorageRoot[], ordered: StorageRoot[]): StorageRoot[] | null {
  const byId = new Map(current.filter(automatic).map((root) => [root.id, root]));
  if (ordered.length !== byId.size || new Set(ordered.map((root) => root.id)).size !== byId.size ||
      ordered.some((root) => !byId.has(root.id))) return null;
  let index = 0;
  return current.map((root) => automatic(root) ? byId.get(ordered[index++].id)! : root);
}

export function StorageLocations() {
  const { roots, setRoots, load, refresh, run, pending } = useStorageRoots();
  const [dialog, setDialog] = useState<StorageDialogTarget | null>(null);
  const dialogSession = useRef(0);
  const renderedDialogSession = dialogSession.current;
  function openDialog(target: StorageDialogTarget) {
    dialogSession.current += 1;
    setDialog(target);
  }
  function closeDialog() {
    dialogSession.current += 1;
    setDialog(null);
  }
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const latest = useRef(roots);
  latest.current = roots;
  const automaticRoots = roots.filter(automatic);
  const manualRoots = roots.filter((root) => !automatic(root));
  const reorderable = automaticRoots.length > 1;
  const enabledAutomaticCount = automaticRoots.filter((root) => root.enabled).length;

  const orderWrites = useRef<Promise<void>>(Promise.resolve());

  function saveOrder(next: StorageRoot[], previous: StorageRoot[]) {
    if (sameOrder(next, previous)) return;
    const merged = withAutomaticOrder(latest.current, next);
    if (!merged) { void refresh(); return; }
    latest.current = merged;
    setRoots(merged);
    pending.current += 1;
    const ids = next.map((root) => root.id);
    orderWrites.current = orderWrites.current.then(async () => {
      try {
        await reorderStorageRoots(ids);
      } catch (error) {
        toast.error((error as Error).message);
      } finally {
        pending.current -= 1;
      }
      if (pending.current === 0) await refresh();
    });
  }

  function moveBy(id: string, delta: number) {
    const current = latest.current.filter(automatic);
    const index = current.findIndex((root) => root.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= current.length) return;
    const next = move(current, index, target);
    saveOrder(next, current);
  }

  if (load.status === "loading" && roots.length === 0) {
    return <p className="text-sm text-subtle-foreground">Loading storage locations…</p>;
  }

  if (load.status === "error") {
    return (
      <div className="space-y-2" role="alert">
        <p className="text-sm text-destructive">{load.message}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
          Try again
        </Button>
      </div>
    );
  }

  function renderRoot(root: StorageRoot, index: number, count: number) {
    const isAutomatic = automatic(root);
    const removable = !isAutomatic || (automaticRoots.length > 1 && (!root.enabled || enabledAutomaticCount > 1));
    return (
      <StorageRow
        key={root.id}
        root={root}
        index={index}
        count={count}
        reorderable={isAutomatic && reorderable}
        manual={!isAutomatic}
        removable={removable}
        onMove={(delta) => moveBy(root.id, delta)}
        onEdit={() => openDialog({ mode: "edit", root })}
        onConfirm={() =>
          run(() =>
            updateStorageRoot(root, {
              kinds: root.kinds,
              reserveBytes: root.reserveSetting,
              enabled: root.enabled,
              confirmIdentity: true,
            }),
          )
        }
        onToggle={() =>
          void run(() =>
            updateStorageRoot(root, {
              kinds: root.kinds,
              reserveBytes: root.reserveSetting,
              enabled: !root.enabled,
            }),
          )
        }
        onRemove={() =>
          void run(async () => {
            await removeStorageRoot(root);
            toast.success(`Removed ${root.path}`);
          })
        }
      />
    );
  }

  return (
    <div className="space-y-3" data-storage-locations>
      <div className="space-y-1">
        <h3 className="text-sm font-medium">Storage locations</h3>
        <p className="text-xs text-subtle-foreground">
          {reorderable
            ? "New downloads go to the first location with room. If it is full or unplugged, the next one is used."
            : automaticRoots.length === 1
              ? "Add another drive so downloads keep going when this one is full or unplugged."
              : "Add a location for automatic downloads. Manual destinations are used only when chosen for a download."}
        </p>
      </div>

      {automaticRoots.length > 0 ? (
        <ol
          aria-label="Automatic download locations"
          className="divide-y divide-border overflow-hidden rounded-lg border border-border"
        >
          {automaticRoots.map((root, index) => renderRoot(root, index, automaticRoots.length))}
        </ol>
      ) : null}

      {manualRoots.length > 0 ? (
        <ol
          aria-label="Manual download destinations"
          className="divide-y divide-border overflow-hidden rounded-lg border border-border"
        >
          {manualRoots.map((root, index) => renderRoot(root, index, manualRoots.length))}
        </ol>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => openDialog({ mode: "add" })}>
          <Plus aria-hidden />
          Add location
        </Button>
        <Button type="button" variant="link" size="sm" onClick={() => setCleanupOpen(true)}>
          Free up space
        </Button>
      </div>

      <StorageLocationDialog
        key={renderedDialogSession}
        target={dialog}
        onClose={closeDialog}
        onSaved={() => {
          if (dialogSession.current === renderedDialogSession) closeDialog();
          void refresh();
        }}
        run={run}
      />
      <CleanupSheet open={cleanupOpen} onOpenChange={setCleanupOpen} onDeleted={() => void refresh()} />
    </div>
  );
}

function StorageRow({
  root,
  index,
  count,
  reorderable,
  manual,
  removable,
  onMove,
  onEdit,
  onConfirm,
  onToggle,
  onRemove,
}: {
  root: StorageRoot;
  index: number;
  count: number;
  reorderable: boolean;
  manual: boolean;
  removable: boolean;
  onMove: (delta: number) => void;
  onEdit: () => void;
  onConfirm: () => Promise<boolean>;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const confirmPending = useRef(false);
  const focusAfterConfirm = useRef(false);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const rootName = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (root.status !== "review" && focusAfterConfirm.current) {
      if (document.activeElement === document.body || document.activeElement === confirmButton.current)
        rootName.current?.focus();
      focusAfterConfirm.current = false;
    }
  }, [root.status]);

  async function confirm() {
    if (confirmPending.current) return;
    confirmPending.current = true;
    focusAfterConfirm.current = document.activeElement === confirmButton.current;
    setConfirming(true);
    try {
      if (!await onConfirm()) focusAfterConfirm.current = false;
    } finally {
      confirmPending.current = false;
      setConfirming(false);
    }
  }

  const status = STATUS[root.online ? "online" : "offline"];
  const total = root.totalBytes ?? 0;
  const used = total > 0 && root.freeBytes !== null ? total - root.freeBytes : 0;
  const usedPercent = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const reservePercent = total > 0 ? Math.min(100 - usedPercent, (root.reserveBytes / total) * 100) : 0;

  return (
    <li
      className="flex items-center gap-2 bg-card px-2 py-3 sm:gap-3 sm:px-3"
      data-storage-root={root.id}
      data-manual-destination={manual ? "" : undefined}
    >
      {reorderable ? (
        <span className="w-4 shrink-0 text-center text-sm tabular-nums text-subtle-foreground">{index + 1}</span>
      ) : null}

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className={cn("space-y-1.5", !root.enabled && "opacity-60")}>
          <div className="flex min-w-0 items-center gap-2">
            <span ref={rootName} tabIndex={-1} className="truncate text-sm font-medium" title={root.path}>
              {root.path}
            </span>
            {root.reviewRequired || root.status === "full" || !root.enabled ? (
              <span className="shrink-0 text-xs text-warning">
                {root.reviewRequired ? "Check needed" : !root.enabled ? "Disabled"
                  : root.capacityReason === "reserve" ? "Free-space reserve reached"
                    : root.capacityReason === "commitments" ? "Space reserved for downloads" : "Disk space low"}
              </span>
            ) : null}
            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", status.className)}>
              {status.label}
            </span>
          </div>
          {manual ? <p className="text-xs text-subtle-foreground">Manual destination</p> : null}
          {total > 0 ? (
            <div
              className="relative h-1.5 overflow-hidden rounded-full bg-muted"
              role="meter"
              aria-label={`${root.path} space used`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={usedPercent}
            >
              <div
                className={cn("absolute inset-y-0 left-0 rounded-full", root.status === "full" ? "bg-warning" : "bg-foreground/50")}
                style={{ width: `${usedPercent}%` }}
              />
              <div
                className="absolute inset-y-0 bg-foreground/15"
                style={{ left: `${usedPercent}%`, width: `${reservePercent}%` }}
              />
            </div>
          ) : null}
          <p className="text-xs text-subtle-foreground">{describe(root)}</p>
          {root.status === "review" ? (
            <button ref={confirmButton} type="button" className={INLINE_ACTION} onClick={() => void confirm()}
              aria-disabled={confirming} aria-label={`Confirm ${root.path} is the right storage location`}>
              {confirming ? "Confirming…" : "Confirm location"}
            </button>
          ) : null}
          {root.enabled && root.status === "full" && root.capacityReason === "reserve" ? (
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={onEdit}>
              Adjust reserve
            </Button>
          ) : null}
        </div>
      </div>

      {reorderable ? (
        <div className="flex shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Move ${root.path} up`}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUp aria-hidden />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Move ${root.path} down`}
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDown aria-hidden />
          </Button>
        </div>
      ) : null}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`More for ${root.path}`}>
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onEdit}>Edit</DropdownMenuItem>
          <DropdownMenuItem onSelect={onToggle}>{root.enabled ? "Turn off" : "Turn on"}</DropdownMenuItem>
          {removable ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                Remove
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

function describe(root: StorageRoot): string {
  if (root.status === "offline")
    return "Unplugged or unreachable. Downloads for this drive wait and resume when it is back.";
  if (root.status === "review")
    return root.lastError || "Confirm this storage location before downloads use it.";
  if (root.status === "off") return "Turned off. New downloads skip this location.";
  const parts: string[] = [];
  const free = formatBytes(root.freeBytes);
  const total = formatBytes(root.totalBytes);
  if (free && total) parts.push(`${free} free of ${total}.`);
  const keep = formatBytes(root.reserveBytes);
  if (keep) parts.push(`Keeps ${keep} free${root.reserveSetting === 0 ? " (automatic)" : ""}.`);
  return parts.join(" ");
}

const INLINE_ACTION =
  "-my-3 inline-flex min-h-11 items-center rounded-sm px-1 text-xs font-medium text-brand-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60 lg:my-0 lg:min-h-0";
