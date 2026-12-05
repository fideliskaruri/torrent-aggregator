/** Shared navigation: owner Browse/Watchlist/Downloads; public guest Library.
 * Settings and Notifications use the shell gear/bell, not competing main tabs.
 * Search is one global action. Account controls stay reachable.
 */

import {
  Bookmark,
  Clapperboard,
  HardDriveDownload,
  Library,
  type LucideIcon,
} from "lucide-react";
import { capabilitiesFor, type Capabilities, type Capability } from "@/lib/capabilities";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown only to people with this capability; absent = everyone. */
  role?: Capability;
  badge?: "pending-requests" | "unread-notifications";
  desktop?: "primary" | "secondary";
  mobile?: "primary" | "more";
  mobileLabel?: string;
  /** Other routes represented by this entry, such as legacy client bookmarks. */
  owns?: readonly string[];
};

/** The search surface. Exported so nothing has to hardcode the route. */
export const SEARCH_HREF = "/search";

/**
 * The one entry the desktop header renders as a search box instead of a link.
 *
 * Search deserves a permanent, always-visible affordance rather than a word in
 * a row of words. It is not a member of {@link PRIMARY_NAV}: the bottom bar
 * holds destinations, and searching is not somewhere you are.
 */
export const HEADER_SEARCH_HREF = SEARCH_HREF;

/**
 * Kept for old bookmarks and presentation maps. It is not a navigation entry.
 */
const EVERYTHING_HREF = "/everything";

/** Where live and finished transfers are shown. Formerly `/client`. */
export const DOWNLOADS_HREF = "/downloads";

/** The quiet inbox. Formerly `/activity`. */
export const NOTIFICATIONS_HREF = "/notifications";

const SETTINGS_HREF = "/settings";

/** One route list supplies the desktop header and the mobile tabs and sheet. */
const NAV_CONFIG: readonly NavItem[] = [
  { href: "/", label: "Browse", icon: Clapperboard, desktop: "primary", mobile: "primary" },
  { href: "/library", label: "Library", icon: Library, role: "canRequest", desktop: "primary", mobile: "primary" },
  { href: "/watchlist", label: "Watchlist", icon: Bookmark, role: "canManage", desktop: "primary", mobile: "primary", owns: ["/library", "/watch-later"] },
  {
    href: DOWNLOADS_HREF,
    label: "Downloads",
    icon: HardDriveDownload,
    role: "canDownload",
    desktop: "primary",
    mobile: "primary",
    owns: ["/client"],
  },
] as const;

const PRIMARY_NAV: readonly NavItem[] = NAV_CONFIG.filter(
  (item) => item.desktop === "primary",
);
const SECONDARY_NAV: readonly NavItem[] = NAV_CONFIG.filter(
  (item) => item.desktop === "secondary",
);
const DESKTOP_NAV: readonly NavItem[] = [...PRIMARY_NAV, ...SECONDARY_NAV];
export const MOBILE_PRIMARY_NAV: readonly NavItem[] = NAV_CONFIG.filter(
  (item) => item.mobile === "primary",
).map((item) => ({ ...item, label: item.mobileLabel ?? item.label }));
export const MOBILE_MORE_NAV: readonly NavItem[] = NAV_CONFIG.filter(
  (item) => item.mobile === "more",
);

/**
 * The desktop header's text links, and where the divider sits among them.
 *
 * Search is not in `DESKTOP_NAV`, so the row is the nav as-is. The function is
 * kept because the header calls it and because the divider position must stay
 * computed rather than hardcoded — a constant here was previously corrected by
 * hand in the header every time the model changed.
 */
export function desktopNavRow(caps?: Capabilities): {
  items: readonly NavItem[];
  dividerIndex: number;
} {
  const items = navFor(DESKTOP_NAV, caps).filter((item) => item.href !== HEADER_SEARCH_HREF);
  const primaryHrefs = new Set(
    PRIMARY_NAV.filter((item) => item.href !== HEADER_SEARCH_HREF).map(
      (item) => item.href,
    ),
  );
  const dividerIndex = items.findIndex((item) => !primaryHrefs.has(item.href));
  return { items, dividerIndex: dividerIndex === -1 ? items.length : dividerIndex };
}

/**
 * The entries of `items` this person may see (the owner's view by default).
 */
export function navFor(items: readonly NavItem[], caps: Capabilities = capabilitiesFor("owner")): NavItem[] {
  return items.filter((item) => !item.role || caps[item.role]);
}

/**
 * The capability a route needs, or null when everyone may open it. The router
 * wraps every page in one guard that reads this, so no page checks roles itself.
 */
const ROUTE_REQUIREMENTS: readonly (readonly [string, Capability])[] = [
  [DOWNLOADS_HREF, "canDownload"],
  ["/client", "canDownload"],
  ["/settings", "canManage"],
  ["/rules", "canManage"],
];

export function routeRequirement(pathname: string): Capability | null {
  const path = pathname.toLowerCase();
  for (const [href, cap] of ROUTE_REQUIREMENTS) if (navActive(path, href)) return cap;
  return null;
}

export function navActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * True when `item` should be highlighted for `pathname`, including the routes
 * it stands in for.
 *
 * Prefer {@link navActiveHref} when rendering a list: `owns` claims can overlap
 * a real entry, and only a list-wide decision can keep exactly one row
 * highlighted.
 */
/**
 * The single entry in `items` that represents `pathname`, or null.
 *
 * A direct href match always beats an `owns` claim. Among direct matches the
 * longest href wins, so a nested route never lights up its parent as well.
 */
export function navActiveHref(
  items: readonly NavItem[],
  pathname: string,
): string | null {
  let direct: NavItem | null = null;
  for (const item of items) {
    if (!navActive(pathname, item.href)) continue;
    if (!direct || item.href.length > direct.href.length) direct = item;
  }
  if (direct) return direct.href;

  for (const item of items) {
    if ((item.owns ?? []).some((href) => navActive(pathname, href))) {
      return item.href;
    }
  }
  return null;
}

/**
 * Header / wayfinding title for the current path.
 *
 * Derived purely from the route (not from which nav item "owns" it). Nav `owns`
 * is for highlighting tabs; the chrome title must name the actual page — e.g.
 * `/about` is "About", not "Settings".
 *
 * Title/media hero pages intentionally return null so the header stays quiet.
 * Keep in sync with every leaf in `router.tsx`.
 */
export function titleForRoute(pathname: string): string | null {
  if (pathname === "/") return "Browse";
  if (navActive(pathname, "/title")) return null;
  if (navActive(pathname, "/about")) return "About";
  if (navActive(pathname, "/rules")) return "Rules";
  if (navActive(pathname, SEARCH_HREF)) return "Search";
  if (navActive(pathname, EVERYTHING_HREF)) return "Search";
  if (navActive(pathname, "/client")) return "Downloads";
  if (navActive(pathname, DOWNLOADS_HREF)) return "Downloads";
  if (navActive(pathname, NOTIFICATIONS_HREF)) return "Notifications";
  if (navActive(pathname, "/watchlist") || navActive(pathname, "/watch-later")) return "Watchlist";
  if (navActive(pathname, "/library")) return "Library";
  if (navActive(pathname, SETTINGS_HREF)) return "Settings";
  return null;
}
