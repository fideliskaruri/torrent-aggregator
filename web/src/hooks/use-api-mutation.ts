import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, send } from "@/lib/api";
import { invalidateSwrCache } from "@/lib/swr-cache";

/**
 * One command endpoint. Safe against double clicks and overlapping calls:
 *
 * - A second `run` with the same body while the first is in flight joins it
 *   instead of sending the command twice.
 * - `pending` stays true until every in-flight call has settled (ref-counted),
 *   so an early finisher can't re-enable the button under a slower call.
 * - Only the most recently started call may set `error`, so a stale failure
 *   never overwrites the outcome of a newer attempt.
 */
export function useApiMutation<TBody, TResult>(
  path: string,
  method = "POST",
): { run: (body: TBody) => Promise<TResult | null>; pending: boolean; error: string | null } {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(new Map<string, Promise<TResult | null>>());
  const countRef = useRef(0);
  const latestRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const run = useCallback(
    (body: TBody) => {
      const key = `${method} ${path} ${safeKey(body)}`;
      const joined = inFlightRef.current.get(key);
      if (joined) return joined;

      const ticket = ++latestRef.current;
      countRef.current += 1;
      setPending(true);
      setError(null);

      const promise = (async () => {
        try {
          const result = await send<TResult>(path, { method, body });
          if (!result.ok) {
            throw result.error ?? new ApiError(`Request failed (${result.status})`, result.status);
          }
          invalidateSwrCache(path);
          return result.data;
        } catch (cause) {
          if (mountedRef.current && ticket === latestRef.current) {
            setError(cause instanceof Error ? cause.message : "Something went wrong. Try again.");
          }
          throw cause;
        } finally {
          inFlightRef.current.delete(key);
          countRef.current = Math.max(0, countRef.current - 1);
          if (mountedRef.current && countRef.current === 0) setPending(false);
        }
      })();
      inFlightRef.current.set(key, promise);
      return promise;
    },
    [method, path],
  );

  return { run, pending, error };
}

function safeKey(body: unknown): string {
  try {
    return JSON.stringify(body) ?? "";
  } catch {
    // Unserialisable bodies are never treated as duplicates.
    return `${Math.random()}`;
  }
}
