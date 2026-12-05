import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, Trash2 } from "lucide-react";
import { Link } from "react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { keepFocusNear } from "@/components/ui/focus-return";
import { BulkBar } from "@/components/tf/bulk-bar";
import { ConfirmAction } from "@/components/tf/confirm-action";
import { DataList } from "@/components/tf/data-list";
import { FilterBar, type FilterField } from "@/components/tf/filter-bar";
import { StatusChip } from "@/components/tf/status-chip";
import { RowIdentity } from "@/components/tf/row-identity";
import { LoadingGlyph } from "@/components/ui/loading";
import { TfEmptyState } from "@/components/tf/empty-state";
import { useSelection } from "@/components/tf/use-selection";
import { isReleasePickLink, PICK_RELEASE_LABEL } from "@/components/releases/release-picker-store";
import { formatWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { NotificationItem, NotificationMutationResult, NotificationOperation } from "@/app/notifications/use-notifications";

const KEY = (item: NotificationItem) => item.id;
const FILTER_FIELDS: readonly FilterField<NotificationItem>[] = [
  { key: "searchText", label: "Search notifications", placeholder: "Search notifications…", kind: "search" },
  { key: "unread", label: "Unread only", kind: "toggle" },
];

export function NotificationsList({
  items,
  unreadCount,
  busy,
  pending,
  onRead,
  onReadMany,
  onReadAll,
  onClearAll,
}: {
  items: NotificationItem[];
  unreadCount: number;
  busy: boolean;
  pending: readonly NotificationOperation[];
  onRead: (item: NotificationItem) => Promise<void>;
  onReadMany: (items: readonly NotificationItem[]) => Promise<NotificationMutationResult>;
  onReadAll: () => Promise<void>;
  onClearAll: () => Promise<void>;
}) {
  const [predicate, setPredicate] = useState<(item: NotificationItem) => boolean>(() => () => true);
  const filtered = useMemo(() => items.filter(predicate), [items, predicate]);
  const selection = useSelection(filtered, KEY);
  const latestSelection = useRef(selection);
  latestSelection.current = selection;
  const [operationError, setOperationError] = useState<string | null>(null);
  const [failures, setFailures] = useState<NotificationMutationResult["failed"]>([]);
  const failedTargets = useRef(new Map<string, NotificationItem>());
  const [batchTrigger, setBatchTrigger] = useState<"selection" | "retry" | null>(null);
  const batchRunning = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    setFailures((current) => {
      const next = current.filter((failure) => !items.some((item) => item.id === failure.id && !item.unread));
      for (const failure of current) if (!next.includes(failure)) failedTargets.current.delete(failure.id);
      return next.length === current.length ? current : next;
    });
  }, [items]);
  const filterChange = useCallback((next: (item: NotificationItem) => boolean) => setPredicate(() => next), []);
  const isPending = (kind: NotificationOperation["kind"], id?: string) => pending.some((operation) =>
    operation.kind === kind && (id == null || operation.ids.includes(id)));
  const empty = items.length ? (
    <TfEmptyState icon={Bell} title="No notifications match" description="Clear the filters to see other notifications." />
  ) : (
    <div data-notifications-empty>
      <TfEmptyState
        icon={Bell}
        title="You're all caught up"
        description="Finished downloads and updates that need your attention will appear here."
        actionLabel="Back to browse"
        actionHref="/"
      />
    </div>
  );
  async function run(action: () => Promise<void>, fallbackMessage: string, rethrow = false) {
    if (!rethrow) setOperationError(null);
    try {
      await action();
    } catch (error) {
      if (alive.current && !rethrow) setOperationError(error instanceof Error ? error.message : fallbackMessage);
      if (rethrow) throw error;
    }
  }

  async function markBatch(targets: readonly NotificationItem[], trigger: "selection" | "retry") {
    if (busy || batchRunning.current) return;
    const selected = targets.filter((item) => item.unread);
    if (!selected.length) return;
    batchRunning.current = true;
    setBatchTrigger(trigger);
    const targetIds = new Set(selected.map((item) => item.id));
    try {
      const result = await onReadMany(selected);
      if (!alive.current || result.stale) return;
      for (const id of result.succeededIds) {
        if (latestSelection.current.selectedIds.has(id)) latestSelection.current.toggle(id);
        failedTargets.current.delete(id);
      }
      for (const failure of result.failed) {
        const target = selected.find((item) => item.id === failure.id);
        if (target) failedTargets.current.set(failure.id, target);
      }
      // Starting another batch must not discard earlier unrelated failures.
      setFailures((current) => [...current.filter((failure) => !targetIds.has(failure.id)), ...result.failed]);
    } catch (error) {
      if (alive.current) {
        for (const item of selected) failedTargets.current.set(item.id, item);
        setFailures((current) => [...current.filter((failure) => !targetIds.has(failure.id)),
          ...selected.map((item) => ({ id: item.id, message: error instanceof Error ? error.message : "Could not mark this notification read. Try again." }))]);
      }
    } finally {
      batchRunning.current = false;
      if (alive.current) setBatchTrigger(null);
    }
  }

  async function markEveryUnread() {
    await run(onReadAll, "Could not mark notifications read. Try again.");
  }

  async function clearNotifications() {
    await run(onClearAll, "Could not clear notifications. Try again.", true);
  }

  async function markOne(item: NotificationItem) {
    await run(
      () => onRead(item),
      "Could not mark this notification read. Try again.",
    );
  }

  return (
    <section className="space-y-4" data-notification-feed>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground" data-notifications-summary>
          {items.length} notifications · {unreadCount} unread
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            aria-disabled={busy || unreadCount === 0 || undefined}
            onClick={() => { if (!busy && unreadCount > 0) void markEveryUnread(); }}
            aria-label="Mark all notifications read"
            data-notifications-read-all
            aria-busy={isPending("read-all") || undefined}
            className="relative min-h-11"
          >
            <span className={isPending("read-all") ? "opacity-0" : undefined}>Mark all read</span>
            {isPending("read-all") ? <span className="absolute inset-0 grid place-items-center"><LoadingGlyph className="size-4" /></span> : null}
          </Button>
          {items.length ? (
            <ConfirmAction
              label={<><Trash2 aria-hidden="true" />Clear all</>}
              title="Clear all notifications?"
              description="This removes every notification from your inbox."
              confirmLabel="Clear notifications"
              onConfirm={clearNotifications}
              variant="ghost"
              buttonProps={{ className: "min-h-11", disabled: busy }}
            />
          ) : null}
        </div>
      </div>
      {operationError ? (
        <Alert variant="destructive">
          <AlertDescription>{operationError}</AlertDescription>
        </Alert>
      ) : null}
      {failures.length ? (
        <Alert variant="destructive" data-notification-failures>
          <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{failures.length} {failures.length === 1 ? "notification wasn’t marked read" : "notifications weren’t marked read"}. {failures[0].message}</span>
            <Button type="button" variant="ghost" className="relative min-h-11" disabled={busy}
              aria-label={`Retry ${failures.length} failed ${failures.length === 1 ? "notification" : "notifications"}`}
              aria-busy={isPending("read-many") && batchTrigger === "retry" || undefined}
              onClick={() => void markBatch(failures.flatMap((failure) => {
                const target = items.find((item) => item.id === failure.id) ?? failedTargets.current.get(failure.id);
                return target ? [target] : [];
              }), "retry")}>
              <span className={isPending("read-many") && batchTrigger === "retry" ? "opacity-0" : undefined}>Retry failed</span>
              {isPending("read-many") && batchTrigger === "retry" ? <span className="absolute inset-0 grid place-items-center"><LoadingGlyph className="size-4" /></span> : null}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <FilterBar fields={FILTER_FIELDS} onPredicateChange={filterChange}>
        {({ activeCount, clearFilters }) => (
          <div className="space-y-4">
            <Card className="gap-0 py-0">
              <DataList
                items={filtered}
                getKey={KEY}
                selection={selection}
                empty={empty}
                noResults={Boolean(items.length && activeCount)}
                onClearFilters={clearFilters}
                className="divide-y divide-border space-y-0"
                renderRow={(item) => (
                  <div
                    data-notification-id={item.id}
                    data-unread={item.unread}
                    className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_6rem] sm:p-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex min-w-0 items-start gap-2">
                        <span aria-hidden className={cn("mt-[18px] size-2 shrink-0 rounded-full", item.unread ? "bg-brand" : "bg-transparent")} />
                        <div className="min-w-0 flex-1">
                          <RowIdentity title={item.title} className={item.unread ? "font-semibold text-foreground" : "text-muted-foreground"} />
                        </div>
                      </div>
                      {item.body ? <p className="break-words text-sm text-muted-foreground">{item.body}</p> : null}
                      <div className="flex min-h-6 flex-wrap items-center gap-2">
                        <StatusChip className="w-16 justify-center" label={item.unread ? "Unread" : "Read"} tone={item.unread ? "active" : "neutral"} />
                        <time className="text-xs text-subtle-foreground" dateTime={item.createdAt}>
                          {formatWhen(item.createdAt, { style: "relative" })}
                        </time>
                      </div>
                    </div>
                    <div className="flex min-h-11 flex-wrap items-start justify-between gap-2 sm:col-start-2 sm:row-start-1 sm:flex-col">
                      {item.link ? (
                        <Button asChild variant="link" className="h-auto min-h-11 max-w-full whitespace-normal px-0 text-left">
                          <Link
                            to={item.link}
                            onClick={() => { if (item.unread) void markOne(item); }}
                            aria-label={`Open ${item.title}`}
                            data-notification-open
                          >
                            {isReleasePickLink(item.link) ? PICK_RELEASE_LABEL : "View details"}
                          </Link>
                        </Button>
                      ) : null}
                    <div className="ml-auto min-h-11 w-24 shrink-0 sm:ml-0">
                    {item.unread ? (() => {
                      const rowBusy = isPending("read-one", item.id) || isPending("read-many", item.id) || isPending("read-all") || isPending("clear-all");
                      return (
                      <Button
                        variant="ghost"
                        aria-disabled={rowBusy || undefined}
                        onClick={(event) => {
                          if (rowBusy) return;
                          keepFocusNear(event.currentTarget);
                          void markOne(item);
                        }}
                        aria-label={`Mark ${item.title} read`}
                        data-notification-read
                        aria-busy={isPending("read-one", item.id) || undefined}
                        className="relative min-h-11"
                      >
                        <span className={isPending("read-one", item.id) ? "opacity-0" : undefined}>Mark read</span>
                        {isPending("read-one", item.id) ? <span className="absolute inset-0 grid place-items-center"><LoadingGlyph className="size-4" /></span> : null}
                      </Button>
                      );
                    })() : null}
                    </div>
                    </div>
                  </div>
                )}
              />
            </Card>
            <BulkBar
              count={selection.selected.length}
              onClear={selection.clear}
              actions={<Button type="button" variant="secondary" disabled={busy || !selection.selected.some((item) => item.unread)}
                onClick={() => void markBatch(selection.selected, "selection")} className="relative min-h-11"
                aria-busy={isPending("read-many") && batchTrigger === "selection" || undefined} data-notifications-read-selected>
                <span className={isPending("read-many") && batchTrigger === "selection" ? "opacity-0" : undefined}>Mark selected read</span>
                {isPending("read-many") && batchTrigger === "selection" ? <span className="absolute inset-0 grid place-items-center"><LoadingGlyph className="size-4" /></span> : null}
              </Button>}
            />
          </div>
        )}
      </FilterBar>
      {items.length === 100 ? (
        <p className="text-xs text-subtle-foreground">Showing the latest 100 notifications. Mark all read also clears older unread entries.</p>
      ) : null}
    </section>
  );
}
