import type { NavigateFunction } from "react-router";
import { SEARCH_HREF } from "@/lib/navigation";

export function searchHistoryIndex(): number {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === "number" ? idx : 0;
}

/** Closing a direct search link follows the same history rule as the loaded overlay. */
export function closeSearchOverlayLocation(navigate: NavigateFunction) {
  if (window.location.pathname !== SEARCH_HREF) return;
  if (searchHistoryIndex() > 0) window.history.back();
  else void navigate("/", { replace: true });
}
