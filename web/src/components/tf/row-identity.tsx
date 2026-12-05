import { ChevronDown } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

/** A compact identity with a full-text path that also works without hover. */
export function RowIdentity({ title, className }: { title: string; className?: string }) {
  return (
    <Collapsible className="min-w-0" data-row-identity>
      <CollapsibleTrigger
        className={cn("group flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
        aria-label={`Full title: ${title}`}
        data-row-identity-trigger
      >
        <span className="min-w-0 flex-1 truncate" title={title}>{title}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent data-row-identity-full>
        <p className="pb-2 text-sm break-words [overflow-wrap:anywhere]">{title}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}
