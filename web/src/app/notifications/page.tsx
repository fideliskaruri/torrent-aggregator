import { NotificationsList } from "@/components/notifications/notifications-list";
import { PageQueryBoundary } from "@/components/tf/page-query-boundary";
import { TfPageHeader } from "@/components/tf/page-header";
import { SkeletonBlock } from "@/components/ui/loading";
import { cn } from "@/lib/utils";
import { useNotifications } from "./use-notifications";

export default function NotificationsPage() {
  return <NotificationsContent />;
}

export function NotificationsContent({ presentation = "page" }: { presentation?: "page" | "panel" }) {
  const notifications = useNotifications();

  return (
    <div className={presentation === "panel" ? "min-w-0" : "container-app"}><div className={presentation === "panel" ? "min-w-0" : "mx-auto w-full max-w-3xl min-w-0 py-6 sm:py-8"}>
      <div className="min-w-0 space-y-5">
        {presentation === "page" && <TfPageHeader title="Notifications" description="Finished downloads and updates that need your attention." />}
        <PageQueryBoundary
          query={notifications.query}
          errorTitle="Could not load notifications"
          skeleton={(visible) => (
            <div
              className={cn("space-y-2.5 transition-opacity duration-150", presentation !== "panel" && !visible && "opacity-0")}
              role="status"
              aria-busy="true"
              aria-label="Loading notifications"
            >
              {Array.from({ length: 5 }, (_, index) => (
                <div key={index} className="flex items-start gap-3 rounded-lg border border-border bg-muted/35 p-3.5" aria-hidden>
                  <SkeletonBlock className="size-9 shrink-0 rounded-md" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <SkeletonBlock className="h-4 w-48 max-w-full" />
                    <SkeletonBlock className="h-3.5 w-72 max-w-full" />
                  </div>
                </div>
              ))}
            </div>
          )}
        >
          {(data) => (
            <NotificationsList
              key={notifications.actorKey}
              items={data.items}
              unreadCount={data.unreadCount}
              busy={notifications.busy}
              pending={notifications.pending}
              onRead={(item) => notifications.markRead(item.id)}
              onReadMany={(selected) => notifications.markManyRead(selected.map((item) => item.id))}
              onReadAll={notifications.markAllRead}
              onClearAll={notifications.clearAll}
            />
          )}
        </PageQueryBoundary>
      </div>
    </div></div>
  );
}
