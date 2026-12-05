import { useEffect, useRef, useState } from "react";
import {
  LOADING_MIN_VISIBLE_MS,
  LOADING_SHOW_DELAY_MS,
} from "./loading-state";

/**
 * Debounced loading flag for skeletons.
 *
 * - A load shorter than `delayMs` never shows the skeleton at all.
 * - Once shown, the skeleton stays for at least `minVisibleMs`, so a response
 *   that lands just after the delay doesn't flash it for a frame. Callers keep
 *   rendering the skeleton while this returns true, even if data has arrived.
 * - `terminal` hides it at once (e.g. the view unmounts or switches mode).
 */
export function useStableLoading(
  active: boolean,
  {
    delayMs = LOADING_SHOW_DELAY_MS,
    minVisibleMs = LOADING_MIN_VISIBLE_MS,
    terminal = false,
  }: {
    delayMs?: number;
    minVisibleMs?: number;
    terminal?: boolean;
  } = {},
) {
  const [visible, setVisible] = useState(false);
  const visibleSinceRef = useRef<number | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    if (active && !terminal) {
      if (visibleSinceRef.current == null) {
        timer = setTimeout(() => {
          visibleSinceRef.current = Date.now();
          setVisible(true);
        }, delayMs);
      }
    } else {
      const visibleSince = visibleSinceRef.current;
      const wait =
        terminal || visibleSince == null
          ? 0
          : Math.max(0, minVisibleMs - (Date.now() - visibleSince));
      const hide = () => {
        visibleSinceRef.current = null;
        setVisible(false);
      };
      if (wait === 0) hide();
      else timer = setTimeout(hide, wait);
    }

    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [active, delayMs, minVisibleMs, terminal]);

  return visible;
}
