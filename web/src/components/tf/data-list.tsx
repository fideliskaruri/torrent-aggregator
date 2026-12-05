import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";

export type ListSelection = {
  selectedIds: Set<string>;
  toggle: (id: string) => void;
  toggleAll: () => void;
  allSelected: boolean;
  someSelected: boolean;
};

export function DataList<T>({
  items,
  getKey,
  renderRow,
  loading = false,
  empty,
  error,
  noResults = false,
  onClearFilters,
  selection,
  selectionLayout = "row",
  selectionHeader = true,
  className,
}: {
  items: readonly T[];
  getKey: (item: T) => string;
  renderRow: (item: T) => ReactNode;
  loading?: boolean;
  empty?: ReactNode;
  error?: ReactNode;
  noResults?: boolean;
  onClearFilters?: () => void;
  selection?: ListSelection;
  /** `overlay` floats the checkbox over the item's top-left corner, for poster grids. */
  selectionLayout?: "row" | "overlay";
  /** A consumer may put select-all in an existing stable toolbar slot. */
  selectionHeader?: boolean;
  className?: string;
}) {
  if (error) return <>{error}</>;
  if (loading) return <div role="status" className="py-8 text-center text-sm text-muted-foreground">Loading…</div>;
  if (!items.length) {
    return noResults ? (
      <div className="space-y-3 py-8 text-center">
        <p className="text-sm text-muted-foreground">No items match these filters.</p>
        {onClearFilters && <button type="button" onClick={onClearFilters} className="text-sm text-brand-foreground underline">Clear filters</button>}
      </div>
    ) : <>{empty}</>;
  }

  return (
    <ul className={cn("space-y-2", className)}>
      {selection && selectionHeader && (
        <li className="col-span-full">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-3" data-list-select-all>
            <span className="flex size-11 shrink-0 items-center justify-center">
              <Checkbox aria-label="Select all items"
                checked={selection.allSelected ? true : selection.someSelected ? "indeterminate" : false}
                onCheckedChange={() => selection.toggleAll()} />
            </span>
            <span className="text-xs text-muted-foreground">Select all</span>
          </label>
        </li>
      )}
      {items.map((item) => {
        const id = getKey(item);
        if (selection && selectionLayout === "overlay") {
          const checked = selection.selectedIds.has(id);
          return (
            <li key={id} className="group/item relative min-w-0">
              {renderRow(item)}
              <label
                className="absolute left-0 top-0 z-[4] flex size-11 cursor-pointer items-start justify-start p-1.5 transition-opacity duration-150"
              >
                <Checkbox aria-label={`Select ${id}`} checked={checked}
                  onCheckedChange={() => selection.toggle(id)}
                  className="border-border bg-card/90 shadow-sm" />
              </label>
            </li>
          );
        }
        return selection ? (
          <li key={id} className="flex min-w-0 items-start gap-3">
            <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center" data-list-select={id}>
              <Checkbox aria-label={`Select ${id}`} checked={selection.selectedIds.has(id)} onCheckedChange={() => selection.toggle(id)} />
            </label>
            <div className="min-w-0 flex-1">{renderRow(item)}</div>
          </li>
        ) : <li key={id} className="min-w-0">{renderRow(item)}</li>;
      })}
    </ul>
  );
}
