import { useCallback, useEffect, useRef, type PointerEvent } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "./button";
import { cn } from "@/lib/utils";

type FieldAttrs = { [key: `data-${string}`]: string | boolean | undefined; "aria-label"?: string };

export interface NumberFieldProps {
  value: string;
  onValueChange: (next: string) => void;
  label: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  id?: string;
  disabled?: boolean;
  describedBy?: string;
  invalid?: boolean;
  className?: string;
  inputClassName?: string;
  inputAttrs?: FieldAttrs;
  decrementAttrs?: FieldAttrs;
  incrementAttrs?: FieldAttrs;
}

/** A raw draft and deliberate steps. Validation, units and saving belong to the caller. */
export function NumberField(props: NumberFieldProps) {
  const { value, onValueChange, label, min, max, step = 1, unit, id,
    disabled = false, describedBy, invalid, className } = props;
  const latest = useRef(props);
  latest.current = props;
  const hold = useRef<{ x: number; y: number; repeated: boolean;
    delay: ReturnType<typeof setTimeout>; repeat?: ReturnType<typeof setInterval> } | null>(null);
  const suppressClick = useRef(false);
  const stop = useCallback((cancel = false) => {
    const current = hold.current;
    if (!current) return;
    clearTimeout(current.delay);
    clearInterval(current.repeat);
    suppressClick.current = cancel || current.repeated;
    hold.current = null;
  }, []);

  useEffect(() => {
    const cancel = () => stop(true);
    window.addEventListener("blur", cancel);
    window.addEventListener("scroll", cancel, true);
    return () => {
      cancel();
      window.removeEventListener("blur", cancel);
      window.removeEventListener("scroll", cancel, true);
    };
  }, [stop]);
  useEffect(() => { if (disabled) stop(true); }, [disabled, stop]);

  const change = (direction: number) => {
    const current = latest.current;
    if (current.disabled) return;
    const parsed = current.value.trim() ? Number(current.value) : NaN;
    const next = Math.max(current.min, Math.min(current.max,
      Number.isFinite(parsed) ? parsed + direction * (current.step ?? 1) : current.min));
    // Avoid floating-point artifacts without changing an in-progress typed draft.
    const text = String(Number(next.toFixed(8)));
    if (text === current.value) { stop(true); return; }
    latest.current = { ...current, value: text };
    current.onValueChange(text);
  };
  const begin = (event: PointerEvent<HTMLButtonElement>, direction: number) => {
    if (event.button !== 0 || disabled || event.currentTarget.getAttribute("aria-disabled") === "true") return;
    stop(true);
    suppressClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    const current = { x: event.clientX, y: event.clientY, repeated: false,
      delay: setTimeout(() => {
        if (hold.current !== current) return;
        current.repeated = true;
        change(direction);
        if (hold.current === current) hold.current.repeat = setInterval(() => change(direction), 100);
      }, 400) };
    hold.current = current;
  };
  const parsed = value.trim() ? Number(value) : NaN;
  const known = Number.isFinite(parsed);
  const stepButton = (direction: number) => (
    <Button type="button" variant="ghost" size="icon" disabled={disabled}
      className="size-11 rounded-none text-muted-foreground hover:bg-accent hover:text-foreground md:size-9 pointer-coarse:size-11"
      aria-label={`${direction < 0 ? "Decrease" : "Increase"} ${label}`}
      {...(direction < 0 ? props.decrementAttrs : props.incrementAttrs)}
      aria-disabled={known && (direction < 0 ? parsed <= min : parsed >= max) || undefined}
      onPointerDown={(event) => begin(event, direction)}
      onPointerMove={(event) => {
        const current = hold.current;
        if (current && Math.hypot(event.clientX - current.x, event.clientY - current.y) > 8) stop(true);
      }}
      onPointerUp={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        stop(event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom);
      }}
      onPointerCancel={() => stop(true)} onLostPointerCapture={() => stop(true)}
      onClick={(event) => {
        if (suppressClick.current && event.detail !== 0) { suppressClick.current = false; return; }
        suppressClick.current = false;
        if (!known || (direction < 0 ? parsed > min : parsed < max)) change(direction);
      }}>
      {direction < 0 ? <Minus aria-hidden /> : <Plus aria-hidden />}
    </Button>
  );
  return (
    <div role="group" aria-label={label} data-number-field
      className={cn("inline-flex w-fit max-w-full items-center overflow-hidden rounded-[9px] border border-border bg-background", className)}>
      {stepButton(-1)}
      <input id={id} type="text" role="spinbutton" inputMode={step % 1 ? "decimal" : "numeric"}
        {...props.inputAttrs}
        value={value} disabled={disabled} aria-label={label} aria-valuemin={min} aria-valuemax={max}
        aria-valuenow={known ? parsed : undefined} aria-invalid={invalid || undefined}
        aria-describedby={describedBy} onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (disabled || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          if (event.key === "Home" || event.key === "End") onValueChange(String(event.key === "Home" ? min : max));
          else change(event.key === "ArrowUp" ? 1 : -1);
        }}
        className={cn("h-11 w-16 min-w-0 border-x border-border bg-transparent px-1.5 text-center text-base tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 aria-invalid:text-destructive disabled:opacity-50 md:h-9 md:text-sm pointer-coarse:h-11", props.inputClassName)} />
      {stepButton(1)}
      {unit ? <span className="px-2.5 text-xs text-muted-foreground">{unit}</span> : null}
    </div>
  );
}
