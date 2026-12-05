import { useState } from "react";
import { Bell, Trash2 } from "lucide-react";
import { Link } from "react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmAction } from "@/components/tf/confirm-action";
import { RowIdentity } from "@/components/tf/row-identity";
import { TfEmptyState } from "@/components/tf/empty-state";
import { isReleasePickLink, PICK_RELEASE_LABEL } from "@/components/releases/release-picker-store";
import { formatWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { NotificationItem } from "@/app/notifications/use-notifications";

export function NotificationsList({
  items,
  clearing,
  onClearAll,
}: {
  items: NotificationItem[];
  clearing: boolean;
  onClearAll: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);

  async function clearNotifications() {
    setError(null);
    try {
      await onClearAll();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not clear notifications. Try again.");
      throw cause;
    }
  }

  if (items.length === 0) {
    return (
      <section data-notification-feed>
        <div data-notifications-empty>
          <TfEmptyState
            icon={Bell}
            title="You're all caught up"
            description="Finished downloads and updates that need your attention will appear here."
            actionLabel="Back to browse"
            actionHref="/"
          />
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-4" data-notification-feed>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground" data-notifications-summary>
          {items.length} recent {items.length === 1 ? "notification" : "notifications"}
        </p>
        <ConfirmAction
          label={<><Trash2 aria-hidden="true" />Clear all</>}
          title="Clear all notifications?"
          description="This removes recent notifications from your feed."
          confirmLabel="Clear notifications"
          onConfirm={clearNotifications}
          variant="ghost"
          buttonProps={{ className: "min-h-11", disabled: clearing }}
        />
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <Card className="gap-0 py-0">
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li
              key={item.id}
              data-notification-id={item.id}
              className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4 sm:p-4"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex min-w-0 items-start gap-2">
                  <span
                    aria-hidden
                    className={cn("mt-[18px] size-2 shrink-0 rounded-full", item.unread ? "bg-brand" : "bg-transparent")}
                  />
                  <div className="min-w-0 flex-1">
                    <RowIdentity
                      title={item.title}
                      className={item.unread ? "font-semibold text-foreground" : "text-muted-foreground"}
                    />
                  </div>
                </div>
                {item.body ? <p className="break-words pl-4 text-sm text-muted-foreground">{item.body}</p> : null}
                <time className="block pl-4 text-xs text-subtle-foreground" dateTime={item.createdAt}>
                  {formatWhen(item.createdAt, { style: "relative" })}
                </time>
              </div>
              {item.link ? (
                <Button asChild variant="link" className="h-auto min-h-11 shrink-0 whitespace-normal px-0 pl-4 text-left sm:pl-0">
                  <Link
                    to={item.link}
                    aria-label={`Open ${item.title}`}
                    data-notification-open
                  >
                    {isReleasePickLink(item.link) ? PICK_RELEASE_LABEL : "View details"}
                  </Link>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}
