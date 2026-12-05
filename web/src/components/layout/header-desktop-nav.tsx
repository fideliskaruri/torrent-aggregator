import { Link, useNavigate } from "react-router";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { type NavItem } from "@/lib/navigation";
import { navPrefetchHandlers } from "@/lib/prefetch";

const NAV_TRIGGER =
  "inline-flex h-9 w-max items-center justify-center rounded-lg px-2.5 py-1.5 text-sm font-medium transition-all outline-none hover:bg-muted focus:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50 data-open:bg-muted/50 data-open:hover:bg-muted data-open:focus:bg-muted";

// Kept verbatim from the old Radix NavigationMenuLink so the links render exactly as before
// (joined, not tailwind-merged: the stylesheet order decided the winners then too).
const NAV_LINK_BASE =
  "flex items-center gap-2 rounded-lg p-2 text-sm transition-all outline-none hover:bg-muted focus:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1 data-active:bg-muted/50 data-active:hover:bg-muted data-active:focus:bg-muted [&_svg:not([class*='size-'])]:size-4";

export function HeaderDesktopNav({
  activeHref,
  dividerHref,
  fold,
  inlineItems,
  moreItems,
  navRef,
  tightLinks,
}: {
  activeHref: string | null;
  dividerHref: string | null;
  fold: number;
  inlineItems: readonly NavItem[];
  moreItems: readonly NavItem[];
  navRef: React.RefObject<HTMLElement | null>;
  tightLinks: boolean;
}) {
  const navigate = useNavigate();
  const moreActive = moreItems.some((item) => item.href === activeHref);

  return (
    <nav
      ref={navRef}
      className="relative hidden md:flex flex-1 min-w-0 max-w-none items-center justify-start overflow-hidden py-1.5 -my-1.5 px-0.5 -mx-0.5"
      data-desktop-nav
      data-header-fold={fold}
      aria-label="Main"
    >
      <ul className="flex flex-none list-none items-center justify-start gap-0.5">
        {inlineItems.map((item) => {
          const active = item.href === activeHref;
          return (
            <li key={item.href} className="relative flex items-center">
              {item.href === dividerHref ? (
                <Separator orientation="vertical" className="mx-1 data-vertical:h-4 data-vertical:self-center" />
              ) : null}
              <Link
                to={item.href}
                {...navPrefetchHandlers(item.href)}
                aria-current={active ? "page" : undefined}
                data-active={active ? "" : undefined}
                className={`${NAV_LINK_BASE} ${cn(
                  NAV_TRIGGER,
                  "h-9 pointer-coarse:h-11 gap-1.5 whitespace-nowrap text-[13px]",
                  tightLinks ? "px-2" : "px-3",
                  active ? "bg-muted text-foreground" : "text-subtle-foreground hover:text-muted-foreground",
                )}`}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
        {moreItems.length ? (
          <li className="relative">
            <DropdownMenu>
              <DropdownMenuTrigger
                data-header-more
                aria-current={moreActive ? "page" : undefined}
                className={cn(
                  NAV_TRIGGER,
                  "h-9 pointer-coarse:h-11 gap-1 px-2 text-[13px] whitespace-nowrap",
                  moreActive ? "bg-muted text-foreground" : "text-subtle-foreground hover:text-muted-foreground",
                )}
              >
                More
                <ChevronDown className="size-3.5" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {moreItems.map((item) => (
                  <DropdownMenuItem
                    key={item.href}
                    onSelect={() => navigate(item.href)}
                    className={cn("min-h-11", item.href === activeHref && "bg-muted text-foreground")}
                  >
                    {item.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
