import { Bell } from "lucide-react";
import { Link, useLocation } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useUnreadNotifications } from "@/app/notifications/use-unread";
import { cn } from "@/lib/utils";
import { useContextPanels } from "@/components/layout/context-panels";
import { navPrefetchHandlers } from "@/lib/prefetch";

export function NotificationBell() {
  const { count, badge } = useUnreadNotifications();
  const pathname = useLocation().pathname;
  const panels = useContextPanels();
  const active = ["/notifications"].some((href) => pathname === href || pathname.startsWith(`${href}/`));
  return (
    <Button asChild variant="ghost"
      className={cn("relative inline-flex h-11 min-w-11 shrink-0", badge ? "gap-0.5 pl-2 pr-1.5" : "w-11 px-0",
        active ? "bg-muted text-foreground" : "text-muted-foreground")}>
      <Link to="/notifications" {...navPrefetchHandlers("/notifications")} aria-label={`Notifications${count ? `, ${count} unread` : ""}`}
        onClick={(event) => panels?.open("notifications", event)}
        aria-current={active ? "page" : undefined}
        data-notification-bell>
        <Bell className="size-5" aria-hidden />
        {/* Count stays in flow so it cannot be cropped by sticky header chrome. */}
        {badge && <Badge variant="solid" data-notification-badge aria-hidden
          className="-mt-4 h-[18px] min-h-[18px] min-w-[18px] rounded-full px-1 text-[12px] font-semibold leading-[18px] tabular-nums">{badge}</Badge>}
      </Link>
    </Button>
  );
}
