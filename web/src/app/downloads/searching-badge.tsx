import { Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { LoadingGlyph } from "@/components/ui/loading";
import { wantedTooltip, type WantedGroup } from "./wanted-groups";

export function SearchingBadge({ groups, label }: { groups: readonly WantedGroup[]; label?: string }) {
  if (!groups.length) return null;
  const searching = groups.some((group) => group.looking);
  const statusLabel = groups.find((group) => group.looking)?.statusLabel ?? groups[0].statusLabel;
  return (
    <Badge
      variant="outline"
      title={wantedTooltip(groups)}
      data-searching-badge
      data-searching={searching || undefined}
      className="max-w-full"
    >
      {searching ? <LoadingGlyph className="size-3" /> : <Search aria-hidden className="size-3" />}
      <span className="truncate">{label ?? statusLabel}</span>
    </Badge>
  );
}
