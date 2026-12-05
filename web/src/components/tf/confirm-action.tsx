import { useRef, useState, type ReactNode } from "react";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/tf/confirm-dialog";

type ButtonProps = ComponentProps<typeof Button>;

export function ConfirmAction({
  label,
  title,
  description,
  confirmLabel = "Confirm",
  onConfirm,
  variant = "destructive",
  confirmVariant = variant === "destructive" ? "destructive" : "default",
  buttonProps,
}: {
  label: ReactNode;
  title: string;
  description?: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void>;
  variant?: ButtonProps["variant"];
  confirmVariant?: "default" | "destructive";
  buttonProps?: Omit<ButtonProps, "children" | "onClick" | "type" | "variant"> &
    { [key: `data-${string}`]: string | boolean | undefined };
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef(false);

  async function confirm() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The action failed. Try again.");
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <Button type="button" variant={variant} onClick={() => setOpen(true)} {...buttonProps}>{label}</Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={<div className="space-y-2">
          {description}
          <div className="min-h-5" aria-live="polite">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
        </div>}
        confirmLabel={confirmLabel}
        variant={confirmVariant}
        busy={pending}
        onConfirm={() => void confirm()}
      />
    </>
  );
}
