import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { SEARCH_HREF } from "@/lib/navigation";
import { hasActiveModal } from "@/components/layout/context-panels";
import {
  OPEN_SEARCH_EVENT,
  type SearchOverlayOpenDetail,
  type SearchOverlayRequest,
} from "@/components/search/search-overlay-event";

const loadSearchOverlay = () =>
  import("@/components/search/search-overlay").then((m) => ({ default: m.SearchOverlayDialog }));

const LazySearchOverlayDialog = lazy(loadSearchOverlay);

export function preloadSearchOverlay() {
  void loadSearchOverlay();
}

export function KeyboardRoot({ children }: { children: React.ReactNode }) {
  useKeyboardShortcuts();
  const [request, setRequest] = useState<SearchOverlayRequest | null>(null);
  const location = useLocation();
  const dismiss = useCallback(() => setRequest(null), []);

  useEffect(() => {
    function onOpen(event: Event) {
      if (hasActiveModal()) return;
      const detail = (event as CustomEvent<SearchOverlayOpenDetail>).detail;
      const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setRequest((current) => ({
        ...detail,
        opener: current ? current.opener : opener,
        pathname: current ? current.pathname : window.location.pathname,
      }));
    }
    window.addEventListener(OPEN_SEARCH_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SEARCH_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (request && location.pathname !== request.pathname && window.location.pathname !== SEARCH_HREF) {
      dismiss();
    }
  }, [dismiss, location, request]);

  return (
    <>
      {children}
      {request ? (
        <Suspense fallback={null}>
          <LazySearchOverlayDialog request={request} onClose={dismiss} />
        </Suspense>
      ) : null}
    </>
  );
}
