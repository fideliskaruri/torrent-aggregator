import { Kbd, KbdGroup } from "@/components/ui/kbd";

/** Only shortcuts the app actually binds (see hooks/use-keyboard-shortcuts.ts). */
const SHORTCUTS = [
  { keys: ["/"], label: "Open search from anywhere" },
  { keys: ["j", "k"], label: "Next / previous result" },
  { keys: ["←", "→"], label: "Move between cards in a browse rail" },
] as const;

/** Version lives in the App section above; this is the rest of the old About page. */
export function KeyboardShortcuts() {
  return (
    <section className="space-y-3" data-keyboard-shortcuts aria-labelledby="keyboard-shortcuts-title">
      <h3 id="keyboard-shortcuts-title" className="text-sm font-medium text-foreground">Keyboard shortcuts</h3>
      <dl className="grid grid-cols-1 gap-3 text-[12px] sm:grid-cols-[auto_1fr] sm:items-center sm:gap-x-4 sm:gap-y-2.5">
        {SHORTCUTS.map(({ keys, label }) => (
          <div key={label} className="min-w-0 sm:contents">
            <dt>
              <KbdGroup>
                {keys.map((key) => <Kbd key={key} className="font-mono">{key}</Kbd>)}
              </KbdGroup>
            </dt>
            <dd className="break-words text-subtle-foreground">{label}</dd>
          </div>
        ))}
        <div className="min-w-0 sm:contents">
          <dt className="flex items-center gap-1 text-muted-foreground"><Kbd className="font-mono">g</Kbd> then</dt>
          <dd className="break-words text-subtle-foreground">
            h browse · s search · w watchlist · c downloads · a notifications · t settings
          </dd>
        </div>
      </dl>
      <p className="text-xs leading-relaxed text-subtle-foreground">
        TorrentFlow is a self-hosted search UI over public torrent indexers. It does not host files or
        magnets. Only download content you have the right to access.
      </p>
    </section>
  );
}
