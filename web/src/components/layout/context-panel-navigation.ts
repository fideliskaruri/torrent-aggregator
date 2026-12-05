export const CONTEXT_PANEL_KEYS = ["tf-panel", "tf-settings-section", "tf-settings-tool", "tf-import-path"] as const;

/** Only a committed same-tab page/task destination should own dismissal focus.
 * Click intent is insufficient: links may be cancelled, download, or open elsewhere.
 * Hashes and panel-only query changes stay within the same background page.
 */
export function shouldSkipContextPanelFocusReturn(panelHref: string, currentHref: string): boolean {
  const from = new URL(panelHref);
  const to = new URL(currentHref);
  if (from.origin !== to.origin) return false;
  if (from.pathname !== to.pathname) return true;
  for (const url of [from, to]) {
    CONTEXT_PANEL_KEYS.forEach((key) => url.searchParams.delete(key));
    url.searchParams.sort();
  }
  return from.searchParams.toString() !== to.searchParams.toString();
}
