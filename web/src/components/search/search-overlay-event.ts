import { DEFAULT_SCOPE_ID } from "@/lib/torrents/search-scopes";
import type { WorkSearchScope } from "@/lib/search/work-search";
import { hasActiveModal } from "@/components/layout/context-panels";

export const OPEN_SEARCH_EVENT = "tf:open-search";

export interface SearchOverlayOpenDetail {
  query?: string;
  preserveUrl?: boolean;
  category?: WorkSearchScope;
}

export interface SearchOverlayRequest extends SearchOverlayOpenDetail {
  opener: HTMLElement | null;
  pathname: string;
}

export function openSearchOverlay(
  initialQuery?: string,
  options: {
    preserveUrl?: boolean;
    category?: WorkSearchScope;
  } = {},
) {
  if (hasActiveModal()) return;
  window.dispatchEvent(
    new CustomEvent(OPEN_SEARCH_EVENT, {
      detail: {
        query: initialQuery ?? "",
        preserveUrl: options.preserveUrl ?? false,
        category: options.category ?? DEFAULT_SCOPE_ID,
      },
    }),
  );
}
