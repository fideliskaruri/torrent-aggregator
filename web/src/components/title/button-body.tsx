import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The inside of every stateful button. A button must not resize when it works or its state changes:
 * - `pending` hides the content (it keeps its box) and overlays a spinner, so loading never changes the size;
 * - `reserve` lists the other labels this button shows in other states; the button is always as wide as the
 *   longest of them, and a label longer than that is truncated rather than growing the button.
 */
export function ButtonBody({
  pending,
  icon,
  children,
  reserve,
}: {
  pending: boolean;
  icon: ReactNode;
  children: ReactNode;
  reserve?: readonly string[];
}) {
  return (
    <>
      <span className={cn("inline-grid min-w-0 items-center justify-items-start", pending && "invisible")}>
        <span className="col-start-1 row-start-1 inline-flex min-w-0 items-center gap-1.5">
          {icon}
          <span className="min-w-0 truncate">{children}</span>
        </span>
        {reserve?.map((label) => (
          <span key={label} aria-hidden className="invisible col-start-1 row-start-1 inline-flex items-center gap-1.5">
            {icon}
            <span>{label}</span>
          </span>
        ))}
      </span>
      {pending ? (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Loader2 className="animate-spin" aria-hidden />
        </span>
      ) : null}
    </>
  );
}